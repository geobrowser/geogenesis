import { act, renderHook, waitFor } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';

import {
  type FullscreenQueueFeed,
  readFullscreenQueue,
  takeFullscreenReturn,
  writeFullscreenQueue,
} from './fullscreen-queue';
import { useFullscreenQueue } from './use-fullscreen-queue';

vi.mock('~/core/auth/identity-token', () => ({ getCachedIdentityToken: async () => 'token-1' }));
vi.mock('~/core/explore/seen-demotion/seen-store', () => ({ seenStore: () => ({ snapshot: () => null }) }));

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
});
