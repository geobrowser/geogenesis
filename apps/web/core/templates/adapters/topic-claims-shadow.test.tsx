import { act, cleanup, render } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FEATURED_TAG_ID, TAG_PROPERTY_ID } from '~/core/constants';

import { claimOrderKey, freezeClaimOrder } from './claim-vote-order';
import type { FeaturedCacheRow, GaiaTopicClaim, TopicClaimsShadowInputs } from './topic-claims-compare';
import TopicClaimsShadow, {
  SHADOW_EVENT,
  SHADOW_MAX_PAIRS,
  SHADOW_READ_TIMEOUT_MS,
  SHADOW_SETTLE_MS,
  type TopicClaimsShadowIo,
  resetTopicClaimsShadowForTests,
} from './topic-claims-shadow';
import type { TopicClaimSeed, TopicClaimSource } from './topic-template-queries';

const captureExperimental = vi.hoisted(() => vi.fn());
const localEdits = vi.hoisted(() => ({ values: [] as unknown[], relations: [] as unknown[] }));

vi.mock('~/core/analytics', () => ({ captureExperimental }));
vi.mock('~/core/io/graphql-client', () => ({ graphql: vi.fn() }));
vi.mock('~/core/sync/store', () => ({
  reactiveValues: { get: () => localEdits.values },
  reactiveRelations: { get: () => localEdits.relations },
}));

const hex = (n: number) => n.toString(16).padStart(32, '0');
const SPACE = 'a'.repeat(32);
const TOPIC = 'c'.repeat(32);
const seed = (n: number): TopicClaimSeed => ({ id: hex(n), title: `Claim ${n}`, spaceId: SPACE });

const featuredEntity = (spaceId = SPACE) =>
  ({
    relations: [{ type: { id: TAG_PROPERTY_ID }, toEntity: { id: FEATURED_TAG_ID }, spaceId, isDeleted: false }],
  }) as unknown as TopicClaimsShadowInputs['entity'];

function votesMap(byClaim: Record<number, number>) {
  return new Map(
    Object.entries(byClaim).map(([n, total]) => [hex(Number(n)), { totalPositive: total, totalNegative: 0 }])
  );
}

/** Inputs for a drawn, held list: `order` on screen, Best order 1..n, the given counts. */
function inputsFor({
  order,
  counts,
  sources = new Map(),
  entity = featuredEntity(),
  votesUpdatedAt = 1_000,
}: {
  order: number[];
  counts: Record<number, number>;
  sources?: Map<string, TopicClaimSource>;
  entity?: TopicClaimsShadowInputs['entity'];
  votesUpdatedAt?: number;
}): TopicClaimsShadowInputs {
  const orderedClaimSeeds = [...order].sort((a, b) => a - b).map(seed);
  const displayedClaimSeeds = order.map(seed);
  const key = claimOrderKey(orderedClaimSeeds, 0);
  return {
    displayedClaimSeeds,
    orderedClaimSeeds,
    agendaLeadCount: 0,
    sourceByHex: sources,
    frozenClaimOrder: freezeClaimOrder(key, displayedClaimSeeds),
    currentClaimOrderKey: key,
    votesByClaim: votesMap(counts),
    votesUpdatedAt: () => votesUpdatedAt,
    signedIn: false,
    entity,
  };
}

function gaia(rows: Array<{ n: number; votes: number }>): GaiaTopicClaim[] {
  return rows.map((row, i) => ({
    position: i + 1,
    entityId: hex(row.n),
    claimSpaceId: SPACE,
    name: `Claim ${row.n}`,
    claimGroup: 'fill',
    source: 'best',
    voteCount: row.votes,
  }));
}

function makeIo(
  live: (topicId: string, spaceId: string, signal: AbortSignal) => Promise<GaiaTopicClaim[]>,
  cache: () => Promise<FeaturedCacheRow[]> = async () => []
) {
  const io = { topicClaims: vi.fn(live), featuredCache: vi.fn(cache) } satisfies TopicClaimsShadowIo;
  return io;
}

const BASE_COUNTS = { 1: 9, 2: 5, 3: 1 };
const PAGE = [1, 2, 3];

async function settle() {
  // Settle wait, then the idle fallback (jsdom has no requestIdleCallback), then the reads.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SHADOW_SETTLE_MS + 1_100);
  });
}

function lastEvent() {
  const calls = captureExperimental.mock.calls.filter(call => call[0] === SHADOW_EVENT);
  return calls.at(-1)?.[1] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetTopicClaimsShadowForTests();
  window.sessionStorage.clear();
  captureExperimental.mockClear();
  localEdits.values = [];
  localEdits.relations = [];
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TopicClaimsShadow', () => {
  it('does not read when the topic is not Featured in this space', async () => {
    const io = makeIo(async () => gaia([]));
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS, entity: featuredEntity('d'.repeat(32)) })}
        io={io}
      />
    );
    await settle();
    expect(io.topicClaims).not.toHaveBeenCalled();
    expect(lastEvent()).toBeUndefined();
  });

  it('logs a match once the order has held still', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ])
    );
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(io.topicClaims).toHaveBeenCalledTimes(1);
    expect(lastEvent()).toMatchObject({
      outcome: 'match',
      page_order: 'votes',
      compared_topic_id: TOPIC,
      compared_space_id: SPACE,
      compared_count: 3,
      cache_outcome: 'unavailable',
      feature_version: 'geo-3940-v1',
    });
  });

  it('waits for the order to stop changing, then reads once', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ])
    );
    const view = render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: [1, 2], counts: BASE_COUNTS })}
        io={io}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHADOW_SETTLE_MS - 500);
    });
    view.rerender(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHADOW_SETTLE_MS - 500);
    });
    expect(io.topicClaims).not.toHaveBeenCalled();
    await settle();
    expect(io.topicClaims).toHaveBeenCalledTimes(1);
  });

  it('new but equal inputs every 500 ms do not restart the wait (R4)', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ])
    );
    const view = render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    for (let i = 0; i < 8; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      view.rerender(
        <TopicClaimsShadow
          topicId={TOPIC}
          spaceId={SPACE}
          inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
          io={io}
        />
      );
    }
    // 4 s of re-renders: the read went out at 3 s (2 s settle + idle), with no extra wait after them.
    expect(io.topicClaims).toHaveBeenCalledTimes(1);
  });

  it('skips the read when unpublished local edits touch the topic or a compared claim', async () => {
    localEdits.values = [{ entity: { id: hex(2) }, isLocal: true, hasBeenPublished: false }];
    const io = makeIo(async () => gaia([]));
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(io.topicClaims).not.toHaveBeenCalled();
    expect(lastEvent()).toBeUndefined();
  });

  it('rerendering and remounting the same pair reads once', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ])
    );
    const ui = () => (
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    const view = render(ui());
    for (let i = 0; i < 10; i++) view.rerender(ui());
    await settle();
    view.unmount();
    render(ui());
    await settle();
    expect(io.topicClaims).toHaveBeenCalledTimes(1);
  });

  it(`stops after ${SHADOW_MAX_PAIRS} pairs in a tab session, across page loads`, async () => {
    const io = makeIo(async () => gaia([{ n: 1, votes: 9 }]));
    for (let i = 0; i < SHADOW_MAX_PAIRS + 1; i++) {
      const topic = hex(1000 + i);
      const view = render(
        <TopicClaimsShadow
          topicId={topic}
          spaceId={SPACE}
          inputs={inputsFor({ order: [1], counts: { 1: 9 } })}
          io={io}
        />
      );
      await settle();
      view.unmount();
      // A reload forgets this load's pairs; the session count still holds.
      if (i === 2) resetTopicClaimsShadowForTests();
    }
    expect(io.topicClaims).toHaveBeenCalledTimes(SHADOW_MAX_PAIRS);
  });

  it('compares without the viewer rows', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 3, votes: 1 },
      ])
    );
    const sources = new Map<string, TopicClaimSource>([[hex(2), 'viewer']]);
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS, sources })}
        io={io}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({ outcome: 'match', compared_count: 2 });
  });

  it('vote_drift when gaia counts moved and explain its order', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 2, votes: 12 },
        { n: 1, votes: 10 },
        { n: 3, votes: 1 },
      ])
    );
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({
      outcome: 'mismatch',
      mismatch_class: 'vote_drift',
      first_diff_position: 1,
      tie_at_diff: false,
      page_at_diff: `${hex(1)}@${SPACE} votes=9`,
    });
  });

  it('order_bug when gaia order contradicts its own counts', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 2, votes: 6 },
        { n: 1, votes: 11 },
        { n: 3, votes: 1 },
      ])
    );
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({ outcome: 'mismatch', mismatch_class: 'order_bug' });
  });

  it('cache not_cached or unavailable never makes a matching pair a mismatch', async () => {
    const live = async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ]);
    const notCached = makeIo(live, async () => [
      { spaceId: SPACE, sectionTopicId: 'e'.repeat(32), entityId: hex(1), itemPosition: 1 },
    ]);
    const view = render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={notCached}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({ outcome: 'match', cache_outcome: 'not_cached', slot_in_cache: false });
    view.unmount();

    resetTopicClaimsShadowForTests();
    const failing = makeIo(live, () => Promise.reject(new Error('boom')));
    render(
      <TopicClaimsShadow
        topicId={hex(77)}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={failing}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({ outcome: 'match', cache_outcome: 'unavailable' });
  });

  it('compares the Featured cache slot', async () => {
    const io = makeIo(
      async () =>
        gaia([
          { n: 1, votes: 9 },
          { n: 2, votes: 5 },
          { n: 3, votes: 1 },
        ]),
      async () => [
        { spaceId: SPACE, sectionTopicId: TOPIC, entityId: hex(1), itemPosition: 1 },
        { spaceId: SPACE, sectionTopicId: TOPIC, entityId: hex(3), itemPosition: 2 },
      ]
    );
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({
      outcome: 'match',
      cache_outcome: 'mismatch',
      cache_first_diff_position: 2,
      slot_in_cache: true,
    });
  });

  it('gaia_ms times the topicClaims read, not the slower cache read beside it', async () => {
    const delay = <T,>(ms: number, value: T) => new Promise<T>(resolve => setTimeout(() => resolve(value), ms));
    const io = makeIo(
      () =>
        delay(
          300,
          gaia([
            { n: 1, votes: 9 },
            { n: 2, votes: 5 },
            { n: 3, votes: 1 },
          ])
        ),
      () => delay(8_000, [] as FeaturedCacheRow[])
    );
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(lastEvent()).toMatchObject({ outcome: 'match', gaia_ms: 300 });
  });

  it('a schema without topicClaims is unavailable; other failures are error; past 15 s is timeout', async () => {
    const cases: Array<[TopicClaimsShadowIo['topicClaims'], string, number]> = [
      [() => Promise.reject(new Error('Cannot query field "topicClaims" on type "Query".')), 'unavailable', 0],
      [() => Promise.reject(Object.assign(new Error('Bad gateway'), { status: 502 })), 'error', 0],
      [() => new Promise(() => {}), 'timeout', SHADOW_READ_TIMEOUT_MS],
    ];
    for (const [index, [live, outcome, wait]] of cases.entries()) {
      resetTopicClaimsShadowForTests();
      captureExperimental.mockClear();
      const view = render(
        <TopicClaimsShadow
          topicId={hex(500 + index)}
          spaceId={SPACE}
          inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
          io={makeIo(live)}
        />
      );
      await settle();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(wait);
      });
      expect(lastEvent()).toMatchObject({ outcome });
      expect(lastEvent()?.mismatch_class).toBeUndefined();
      view.unmount();
    }
  });

  it('a gaia row without its ids is error bad_rows, not a throw (every field is nullable)', async () => {
    const rows = gaia([
      { n: 1, votes: 9 },
      { n: 2, votes: 5 },
      { n: 3, votes: 1 },
    ]);
    const broken = [rows[0], { ...rows[1], entityId: null }, rows[2]] as unknown as GaiaTopicClaim[];
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={makeIo(async () => broken)}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({ outcome: 'error', error_code: 'bad_rows' });
    expect(lastEvent()?.mismatch_class).toBeUndefined();
  });

  it('a cache row without its ids makes the cache unavailable, not a throw', async () => {
    const io = makeIo(
      async () =>
        gaia([
          { n: 1, votes: 9 },
          { n: 2, votes: 5 },
          { n: 3, votes: 1 },
        ]),
      async () =>
        [
          { spaceId: SPACE, sectionTopicId: TOPIC, entityId: hex(1), itemPosition: 1 },
          { spaceId: SPACE, sectionTopicId: null, entityId: hex(2), itemPosition: 2 },
        ] as unknown as FeaturedCacheRow[]
    );
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({ outcome: 'match', cache_outcome: 'unavailable', slot_in_cache: false });
  });

  it('a fault inside the compare logs error compare_failed instead of rejecting unhandled', async () => {
    // A store row the local-edits check can't read: it throws inside the compare.
    localEdits.values = [null];
    const io = makeIo(async () => gaia([{ n: 1, votes: 9 }]));
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({
      outcome: 'error',
      error_code: 'compare_failed',
      compared_topic_id: TOPIC,
      compared_space_id: SPACE,
    });
  });

  it('a compare fault before the read logs once, not again on each later change to the list', async () => {
    localEdits.values = [null];
    const io = makeIo(async () => gaia([{ n: 1, votes: 9 }]));
    const ui = (order: number[]) => (
      <TopicClaimsShadow topicId={TOPIC} spaceId={SPACE} inputs={inputsFor({ order, counts: BASE_COUNTS })} io={io} />
    );
    const view = render(ui(PAGE));
    await settle();
    view.rerender(ui([1, 2]));
    await settle();
    view.rerender(ui([2, 1, 3]));
    await settle();
    const failed = captureExperimental.mock.calls.filter(
      call => call[0] === SHADOW_EVENT && (call[1] as Record<string, unknown>).error_code === 'compare_failed'
    );
    expect(failed).toHaveLength(1);
    expect(io.topicClaims).not.toHaveBeenCalled();
  });

  it('logs nothing when the page is left before the read lands', async () => {
    let resolve: (rows: GaiaTopicClaim[]) => void = () => {};
    const io = makeIo(
      (_topic, _space, signal) =>
        new Promise((res, reject) => {
          resolve = res;
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const view = render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(io.topicClaims).toHaveBeenCalledTimes(1);
    view.unmount();
    resolve(gaia([{ n: 1, votes: 9 }]));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHADOW_READ_TIMEOUT_MS);
    });
    expect(lastEvent()).toBeUndefined();
  });

  it('leaving during the idle wait (visible tab) starts no read', async () => {
    const io = makeIo(async () => gaia([{ n: 1, votes: 9 }]));
    const view = render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    // Past the settle wait, inside the idle step (jsdom's 1 s fallback).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHADOW_SETTLE_MS + 500);
    });
    view.unmount();
    await settle();
    expect(io.topicClaims).not.toHaveBeenCalled();
    expect(lastEvent()).toBeUndefined();
  });

  it('a change during the idle wait restarts the settle wait', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ])
    );
    const view = render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: [1, 2], counts: BASE_COUNTS })}
        io={io}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SHADOW_SETTLE_MS + 500);
    });
    view.rerender(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(io.topicClaims).not.toHaveBeenCalled();
    await settle();
    expect(io.topicClaims).toHaveBeenCalledTimes(1);
  });

  it('a hidden tab waits until it is shown', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ])
    );
    render(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={inputsFor({ order: PAGE, counts: BASE_COUNTS })}
        io={io}
      />
    );
    await settle();
    expect(io.topicClaims).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(io.topicClaims).toHaveBeenCalledTimes(1);
  });

  it('judges page_order by the counts the order was drawn with, not a later refetch (R3)', async () => {
    const io = makeIo(async () =>
      gaia([
        { n: 1, votes: 9 },
        { n: 2, votes: 5 },
        { n: 3, votes: 1 },
      ])
    );
    const first = inputsFor({ order: PAGE, counts: BASE_COUNTS });
    const view = render(<TopicClaimsShadow topicId={TOPIC} spaceId={SPACE} inputs={first} io={io} />);
    // The counts refetch (window focus) while waiting; the held order and its identity stay.
    view.rerender(
      <TopicClaimsShadow
        topicId={TOPIC}
        spaceId={SPACE}
        inputs={{ ...first, votesByClaim: votesMap({ 1: 1, 2: 2, 3: 30 }), votesUpdatedAt: () => 5_000 }}
        io={io}
      />
    );
    await settle();
    expect(lastEvent()).toMatchObject({ page_order: 'votes', votes_refetched_before_read: true, outcome: 'match' });
  });
});
