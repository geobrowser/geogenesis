import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';
import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { TOPIC_TYPE_ID } from '~/core/constants';

import {
  type ExploreInsertsCursor,
  decodeInsertsCursor,
  encodeInsertsCursor,
  fetchExploreInserts,
} from './fetch-explore-inserts';

const mocks = vi.hoisted(() => ({
  fetchFeed: vi.fn(),
  graphql: vi.fn(),
  rowsByIds: vi.fn(),
}));

vi.mock('./fetch-explore-feed', async importOriginal => ({
  ...(await importOriginal<typeof import('./fetch-explore-feed')>()),
  fetchExploreFeed: (args: unknown) => mocks.fetchFeed(args),
}));
vi.mock('~/core/io/graphql-client', () => ({
  graphql: (args: { decoder: (data: unknown) => unknown; variables: unknown }) =>
    Effect.promise(async () => args.decoder(await mocks.graphql(args.variables))),
}));
vi.mock('~/core/profile/explore-rows-by-ids', () => ({
  fetchExploreRowsByIds: (...args: unknown[]) => mocks.rowsByIds(...args),
}));

const FEATURED_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const FEATURED_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ELSEWHERE = 'cccccccccccccccccccccccccccccccc';
const browse: BrowseSidebarData = {
  featured: [
    { id: FEATURED_A, name: 'A', image: null },
    { id: FEATURED_B, name: 'B', image: null },
  ],
  editorOf: [],
  memberOf: [],
  documentationImage: null,
  personalSpaceId: null,
} as unknown as BrowseSidebarData;

const claimItem = (id: string) => ({
  entityId: id,
  spaceId: FEATURED_A,
  types: [{ id: CLAIM_TYPE_ID, name: 'Claim' }],
  ranking: { version: 'best-1' },
});
const topicRow = (id: string, spaceId: string, typed = true) => ({
  entityId: id,
  spaceId,
  types: typed ? [{ id: TOPIC_TYPE_ID, name: 'Topic' }] : [],
  createdAtSec: 0,
  title: id,
  description: null,
  imageUrl: null,
  recordingUrls: [],
  debateVideoUrls: [],
  debateClaim: null,
  commentCount: 0,
  isMemberOrEditor: false,
});

const START: ExploreInsertsCursor = { claims: { ended: false, cursor: null }, topics: { ended: false, offset: 0 } };

beforeEach(() => {
  mocks.fetchFeed.mockReset();
  mocks.fetchFeed.mockResolvedValue({
    items: [claimItem('c1'), claimItem('c2')],
    nextCursor: 'w1:abc.def=',
    feed: { name: 'best', version: 'best-1' },
  });
  mocks.graphql.mockReset();
  mocks.graphql.mockResolvedValue({ topicSuggestionsForSpaces: [{ id: 't1' }, { id: 't2' }] });
  mocks.rowsByIds.mockReset();
  mocks.rowsByIds.mockResolvedValue([topicRow('t1', FEATURED_B), topicRow('t2', ELSEWHERE, false)]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('inserts cursor', () => {
  it.each<ExploreInsertsCursor>([
    START,
    { claims: { ended: false, cursor: 'w1:abc.def=' }, topics: { ended: false, offset: 24 } },
    { claims: { ended: true }, topics: { ended: false, offset: 12 } },
    { claims: { ended: false, cursor: 'opaque/with+chars' }, topics: { ended: true } },
  ])('round-trips %j', cursor => {
    expect(decodeInsertsCursor(encodeInsertsCursor(cursor))).toEqual(cursor);
  });

  it('is null once both streams have ended', () => {
    expect(encodeInsertsCursor({ claims: { ended: true }, topics: { ended: true } })).toBeNull();
  });

  it.each(['', 'garbage', 'x1.s', 'x2.s.0', 'x1.***.0', 'x1.s.-3', 'x1.s.abc'])('reads %j as the start', raw => {
    expect(decodeInsertsCursor(raw)).toEqual(START);
  });
});

describe('fetchExploreInserts', () => {
  const run = (overrides: Partial<Parameters<typeof fetchExploreInserts>[0]> = {}) =>
    fetchExploreInserts({ browse, sort: 'best', time: 'all', spaceFilterIds: null, cursor: START, ...overrides });

  it("asks Explore's claim feed for claims only, anonymously, with the debate-tag gate and no lead check", async () => {
    await run();
    expect(mocks.fetchFeed).toHaveBeenCalledWith(
      expect.objectContaining({
        sort: 'best',
        typeIds: [CLAIM_TYPE_ID],
        walletAddress: null,
        memberOrEditorSpaceIds: [],
        requireDebateTagOnClaims: true,
        leadWithPlayableDebate: false,
        cursor: null,
      })
    );
  });

  it('tags each card with its slot and the mix version, and moves both cursors past what it returned', async () => {
    const page = await run();
    expect(page.claims.map(c => c.ranking)).toEqual([
      { version: 'best-1+mix.1', slot: 'claim' },
      { version: 'best-1+mix.1', slot: 'claim' },
    ]);
    expect(page.topics.map(t => t.ranking)).toEqual([
      { version: 'topic-suggestions.1+mix.1', slot: 'topic' },
      { version: 'topic-suggestions.1+mix.1', slot: 'topic' },
    ]);
    // Two topics came back for 22 asked: the topic stream has ended.
    expect(decodeInsertsCursor(page.nextCursor)).toEqual({
      claims: { ended: false, cursor: 'w1:abc.def=' },
      topics: { ended: true },
    });
    expect(page.ended).toEqual({ claims: false, topics: true });
    expect(page.partial).toBe(false);
  });

  it('asks for topics across every space in scope in one call, and keeps one that lives elsewhere', async () => {
    const page = await run();
    expect(mocks.graphql).toHaveBeenCalledTimes(1);
    expect(mocks.graphql.mock.calls[0]![0]).toEqual({
      spaceIds: [FEATURED_A, FEATURED_B],
      first: 22,
      offset: 0,
      filter: { spaceIds: { overlaps: [FEATURED_A, FEATURED_B] } },
    });
    expect(page.topics.map(t => [t.entityId, t.spaceId])).toEqual([
      ['t1', FEATURED_B],
      ['t2', ELSEWHERE],
    ]);
    // Drawn as a topic even when its display space carries no type relation.
    expect(page.topics[1]!.types[0]!.id).toBe(TOPIC_TYPE_ID);
    expect(page.topics[0]!.spaceName).toBe('B');
  });

  it('pages topics by offset while full pages come back', async () => {
    mocks.graphql.mockResolvedValue({
      topicSuggestionsForSpaces: Array.from({ length: 22 }, (_, i) => ({ id: `t${i}` })),
    });
    const page = await run({ cursor: { ...START, topics: { ended: false, offset: 22 } } });
    expect(mocks.graphql.mock.calls[0]![0]).toMatchObject({ offset: 22 });
    expect(decodeInsertsCursor(page.nextCursor).topics).toEqual({ ended: false, offset: 44 });
    expect(page.ended).toEqual({ claims: false, topics: false });
  });

  it('scopes to one tab space', async () => {
    await run({ spaceFilterIds: [FEATURED_B] });
    expect(mocks.fetchFeed.mock.calls[0]![0]).toMatchObject({ spaceFilterIds: [FEATURED_B] });
    expect(mocks.graphql.mock.calls[0]![0]).toMatchObject({ spaceIds: [FEATURED_B] });
  });

  it('keeps the topics and the claim cursor when the claim stream runs past its budget', async () => {
    vi.useFakeTimers();
    mocks.fetchFeed.mockReturnValue(new Promise(() => {}));
    const pending = run({
      cursor: { claims: { ended: false, cursor: 'w1:keep' }, topics: { ended: false, offset: 0 } },
    });
    await vi.advanceTimersByTimeAsync(1_800);
    const page = await pending;
    expect(page.claims).toEqual([]);
    expect(page.topics).toHaveLength(2);
    expect(page.partial).toBe(true);
    expect(decodeInsertsCursor(page.nextCursor).claims).toEqual({ ended: false, cursor: 'w1:keep' });
  });

  it('keeps the claims and the topic offset when the topic stream fails', async () => {
    mocks.graphql.mockRejectedValue(new Error('gaia down'));
    const page = await run({ cursor: { ...START, topics: { ended: false, offset: 36 } } });
    expect(page.claims).toHaveLength(2);
    expect(page.topics).toEqual([]);
    expect(page.partial).toBe(true);
    expect(decodeInsertsCursor(page.nextCursor).topics).toEqual({ ended: false, offset: 36 });
  });

  it('asks nothing of an ended stream', async () => {
    await run({ cursor: { claims: { ended: true }, topics: { ended: false, offset: 0 } } });
    expect(mocks.fetchFeed).not.toHaveBeenCalled();
  });
});
