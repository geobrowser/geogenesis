import { act, renderHook, waitFor } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import type { ExploreFeedItem } from '~/core/explore/explore-card-item';
import { composeSeenPages } from '~/core/explore/seen-demotion/hide-seen';
import type { SeenEntry } from '~/core/explore/seen-demotion/seen-store';

import {
  type FullscreenQueueFeed,
  queueFrom,
  readFullscreenQueue,
  takeFullscreenReturn,
  writeFullscreenQueue,
} from './fullscreen-queue';
import { fetchQueuePage, useFullscreenQueue } from './use-fullscreen-queue';

const seen = vi.hoisted(() => ({ snapshot: null as Map<string, unknown> | null }));
vi.mock('~/core/auth/identity-token', () => ({ getCachedIdentityToken: async () => 'token-1' }));
vi.mock('~/core/explore/seen-demotion/seen-store', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/explore/seen-demotion/seen-store')>()),
  seenStore: () => ({ snapshot: () => seen.snapshot }),
}));

const DEBATE = { id: DEBATE_TYPE_ID, name: 'Debate' };
const CLAIM = { id: 'claim-type', name: 'Claim' };
const feedItem = (entityId: string, spaceId: string, type = DEBATE) => ({ entityId, spaceId, types: [type] });

const entries = [
  { debateId: 'd1', spaceId: 's1' },
  { debateId: 'd2', spaceId: 's2' },
  { debateId: 'd3', spaceId: 's1' },
];

function feed(nextPageParam: string | null): FullscreenQueueFeed {
  return {
    input: {
      apiEndpoint: '/api/explore/feed',
      sort: 'best',
      time: undefined,
      spaceIds: [],
      typeIds: undefined,
      topicIds: [],
      followedTopicIds: [],
      fixedParams: {},
    },
    viewerAddress: '0xabc',
    sendIdentityToken: true,
    nextPageParam,
  };
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  seen.snapshot = null;
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useFullscreenQueue', () => {
  it('is a cold link without `fq`, or with one this tab has no record of', async () => {
    expect(renderHook(() => useFullscreenQueue(null, 'd1')).result.current).toEqual({ status: 'none' });
    const { result } = renderHook(() => useFullscreenQueue('missing', 'd1'));
    await waitFor(() => expect(result.current).toEqual({ status: 'none' }));
  });

  it('is a cold link when the record does not hold the debate on screen', async () => {
    const nonce = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: null, entries });
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd9'));
    await waitFor(() => expect(result.current).toEqual({ status: 'none' }));
  });

  it('starts at the debate on screen and marks the entry for Back when the click was just now', async () => {
    const nonce = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: null, entries })!;
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd2'));
    await waitFor(() => expect(result.current.status).toBe('queued'));
    if (result.current.status !== 'queued') throw new Error('not queued');
    expect(result.current.queue.entries.map(entry => entry.debateId)).toEqual(['d2', 'd3']);
    // No feed to page: the queue ends where Explore's rows did.
    expect(result.current.queue.ended).toBe(true);
    expect(window.history.state).toMatchObject({ geoFrom: 'explore', geoFromQueue: nonce });
    expect(result.current.queue.backToSource).toBe(true);
    expect(result.current.queue.historyMarker).toEqual({ geoFrom: 'explore', geoFromQueue: nonce });
  });

  it('keeps an entry found tagged (a reload) as one to go Back from', async () => {
    const nonce = writeFullscreenQueue(
      { source: 'explore', returnHref: '/explore', feed: null, entries },
      Date.now() - 5 * 60_000
    )!;
    window.history.replaceState({ geoFrom: 'explore', geoFromQueue: nonce }, '');
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd1'));
    await waitFor(() => expect(result.current.status).toBe('queued'));
    if (result.current.status !== 'queued') throw new Error('not queued');
    expect(result.current.queue.backToSource).toBe(true);
  });

  it('stays one to go Back from when the page remounts on an entry Next replaced without our keys', async () => {
    const nonce = writeFullscreenQueue(
      { source: 'explore', returnHref: '/explore', feed: null, entries },
      Date.now() - 5 * 60_000
    )!;
    window.history.replaceState({ geoFrom: 'explore', geoFromQueue: nonce }, '');
    const first = renderHook(() => useFullscreenQueue(nonce, 'd1'));
    await waitFor(() => expect(first.result.current.status).toBe('queued'));
    first.unmount();
    // The route catching up with the URL (`ResyncRouteToUrl`): a router.replace, which drops our keys.
    window.history.replaceState({ __NA: true }, '');
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd2'));
    await waitFor(() => expect(result.current.status).toBe('queued'));
    if (result.current.status !== 'queued') throw new Error('not queued');
    expect(result.current.queue.backToSource).toBe(true);
    expect(window.history.state).toMatchObject({ geoFrom: 'explore', geoFromQueue: nonce });
  });

  it('starts the coming-back clock when full screen is left, not at the last move', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const nonce = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: null, entries })!;
      const { result, unmount } = renderHook(() => useFullscreenQueue(nonce, 'd1'));
      await waitFor(() => expect(result.current.status).toBe('queued'));
      if (result.current.status !== 'queued') throw new Error('not queued');
      result.current.queue.onActiveChange('d2');
      // One debate watched for longer than the return window.
      vi.setSystemTime(Date.now() + 15 * 60_000);
      unmount();
      expect(takeFullscreenReturn('explore')).toBe('d2');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not mark an entry opened long after the click (a restored tab)', async () => {
    const nonce = writeFullscreenQueue(
      { source: 'explore', returnHref: '/explore', feed: null, entries },
      Date.now() - 5 * 60_000
    );
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd1'));
    await waitFor(() => expect(result.current.status).toBe('queued'));
    expect(window.history.state?.geoFrom).toBeUndefined();
    if (result.current.status !== 'queued') throw new Error('not queued');
    expect(result.current.queue.backToSource).toBe(false);
  });

  it("appends the feed's next page of debates, as the reader's account, and records the new cursor", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [feedItem('d3', 's1'), feedItem('c1', 's1', CLAIM), feedItem('d4', 's3')],
          nextCursor: 'cursor-3',
        })
      )
    );
    const nonce = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: feed('cursor-2'), entries })!;
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd1'));
    await waitFor(() => expect(result.current.status).toBe('queued'));
    if (result.current.status !== 'queued') throw new Error('not queued');
    expect(result.current.queue.ended).toBe(false);

    act(() => (result.current as { queue: { onNearEnd: () => void } }).queue.onNearEnd());
    await waitFor(() =>
      expect(result.current.status === 'queued' && result.current.queue.entries.map(entry => entry.debateId)).toEqual([
        'd1',
        'd2',
        'd3',
        'd4',
      ])
    );

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toContain('cursor=cursor-2');
    expect((init as RequestInit).headers).toEqual({ authorization: 'Bearer token-1' });
    expect(readFullscreenQueue(nonce)?.feed?.nextPageParam).toBe('cursor-3');
    expect(readFullscreenQueue(nonce)?.entries.map(entry => entry.debateId)).toEqual(['d1', 'd2', 'd3', 'd4']);
  });

  it('skips a next-page repeat of a debate above the one clicked, as the record does', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ items: [feedItem('d1', 's1'), feedItem('d4', 's3')], nextCursor: null }))
    );
    const nonce = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: feed('cursor-2'), entries })!;
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd2'));
    await waitFor(() => expect(result.current.status).toBe('queued'));

    act(() => (result.current as { queue: { onNearEnd: () => void } }).queue.onNearEnd());
    await waitFor(() => expect(result.current.status === 'queued' && result.current.queue.ended).toBe(true));
    expect(result.current.status === 'queued' && result.current.queue.entries.map(entry => entry.debateId)).toEqual([
      'd2',
      'd3',
      'd4',
    ]);
    expect(readFullscreenQueue(nonce)?.entries.map(entry => entry.debateId)).toEqual(['d1', 'd2', 'd3', 'd4']);
  });

  it('ends at the last page, and after a failed one, instead of asking again', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ items: [feedItem('d5', 's1')], nextCursor: null })));
    const nonce = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: feed('cursor-2'), entries })!;
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd1'));
    await waitFor(() => expect(result.current.status).toBe('queued'));
    act(() => (result.current as { queue: { onNearEnd: () => void } }).queue.onNearEnd());
    await waitFor(() => expect(result.current.status === 'queued' && result.current.queue.ended).toBe(true));
    act(() => (result.current as { queue: { onNearEnd: () => void } }).queue.onNearEnd());
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(new Response('nope', { status: 503 }));
    const failing = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: feed('c'), entries })!;
    const second = renderHook(() => useFullscreenQueue(failing, 'd1'));
    await waitFor(() => expect(second.result.current.status).toBe('queued'));
    act(() => (second.result.current as { queue: { onNearEnd: () => void } }).queue.onNearEnd());
    await waitFor(() =>
      expect(second.result.current.status === 'queued' && second.result.current.queue.ended).toBe(true)
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the list on screen equal to the record after an append, so a remount reads the same', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [feedItem('d1', 's1'), feedItem('d3', 's2'), feedItem('d4', 's3'), feedItem('d4', 's1')],
          nextCursor: 'cursor-3',
        })
      )
    );
    const nonce = writeFullscreenQueue({ source: 'explore', returnHref: '/explore', feed: feed('cursor-2'), entries })!;
    const { result } = renderHook(() => useFullscreenQueue(nonce, 'd2'));
    await waitFor(() => expect(result.current.status).toBe('queued'));
    act(() => (result.current as { queue: { onNearEnd: () => void } }).queue.onNearEnd());
    await waitFor(() => expect(result.current.status === 'queued' && result.current.queue.loadingMore).toBe(false));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    if (result.current.status !== 'queued') throw new Error('not queued');
    const onScreen = result.current.queue.entries;
    expect(onScreen).toEqual([
      { debateId: 'd2', spaceId: 's2' },
      { debateId: 'd3', spaceId: 's1' },
      { debateId: 'd4', spaceId: 's3' },
    ]);
    expect(queueFrom(readFullscreenQueue(nonce)!.entries, 'd2')).toEqual(onScreen);
    const remount = renderHook(() => useFullscreenQueue(nonce, 'd2'));
    await waitFor(() => expect(remount.result.current.status).toBe('queued'));
    expect(remount.result.current.status === 'queued' && remount.result.current.queue.entries).toEqual(onScreen);
  });
});

describe('fetchQueuePage', () => {
  const hex = (n: number) => n.toString(16).padStart(32, '0');
  const debate = (n: number, lead = false): ExploreFeedItem =>
    ({
      entityId: hex(n),
      spaceId: 's1',
      types: [DEBATE],
      createdAtSec: n,
      ranking: { version: 'best-1' },
      ...(lead ? { playableLead: true } : {}),
    }) as ExploreFeedItem;
  const CONFIG = { minViews: 2, days: 3 };
  const debateIds = (items: readonly ExploreFeedItem[]) =>
    items.filter(item => item.types.some(type => type.id === DEBATE_TYPE_ID)).map(item => item.entityId);

  it('composes a later page as Explore does after the pages before it: reserve fill kept, no lead swap', async () => {
    const now = Math.floor(Date.now() / 1000);
    const snapshot = new Map<string, SeenEntry>([[hex(1), { views: [now - 7_200, now - 3_600], engagedAt: null }]]);
    seen.snapshot = snapshot;
    // Page 1 hides seen debate 1 and fills its slot with 10, the head of page 2 (its reserve).
    const page1 = { items: [debate(0), debate(1), debate(2)], reserve: [debate(10, true), debate(11)], config: CONFIG };
    // Page 2's lead and a newer playable debate: Explore swaps the lead in on the first page only.
    const page2 = {
      items: [debate(10, true), debate(11), debate(12, true)],
      reserve: [debate(20), debate(21)],
      config: CONFIG,
    };
    const explore = composeSeenPages([page1, page2], { snapshot, nowSec: now });
    const shownByPage1 = composeSeenPages([page1], { snapshot, nowSec: now });
    expect(debateIds(shownByPage1)).toEqual([hex(0), hex(2), hex(10)]);
    const expected = debateIds(explore.slice(shownByPage1.length));
    expect(expected).toEqual([hex(11), hex(12), hex(20)]);

    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ items: page2.items, reserve: page2.reserve, seenDemotion: CONFIG, nextCursor: 'cursor-3' })
      )
    );
    const page = await fetchQueuePage(
      feed('cursor-2'),
      debateIds(shownByPage1).map(debateId => ({ debateId, spaceId: 's1' }))
    );
    expect(page.entries.map(entry => entry.debateId)).toEqual(expected);
  });

  it("asks a mixed feed's next page for debates only, as the cursor it carries counts them", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ items: [], reserve: [], nextCursor: null })));
    const mixed = feed('cursor-2');
    await fetchQueuePage({ ...mixed, input: { ...mixed.input, mix: true } });
    const url = new URL(String(fetchMock.mock.calls.at(-1)![0]), 'http://localhost');
    expect(url.searchParams.get('debatesOnly')).toBe('1');
    expect(url.searchParams.get('cursor')).toBe('cursor-2');
  });
});
