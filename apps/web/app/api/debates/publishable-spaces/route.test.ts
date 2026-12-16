import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET, resetPublishableSpacesForTests } from './route';

const mocks = vi.hoisted(() => ({
  listEditorSpaceIds: vi.fn(),
  reportEvent: vi.fn(),
}));

vi.mock('~/core/telemetry/logger', () => ({ reportEvent: (event: unknown) => mocks.reportEvent(event) }));
vi.mock('~/core/debates/server/acceptor-config', () => ({
  getDebateAcceptorConfig: () => ({ privateKey: `0x${'1'.repeat(64)}`, spaceId: 'acceptor' }),
}));
vi.mock('~/core/debates/server/editor-spaces', () => ({
  listEditorSpaceIds: (id: string) => mocks.listEditorSpaceIds(id),
}));

const TTL_MS = 5 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  mocks.listEditorSpaceIds.mockReset();
  mocks.reportEvent.mockReset();
  resetPublishableSpacesForTests();
});

afterEach(() => {
  vi.useRealTimers();
});

async function get() {
  const response = await GET();
  return { spaceIds: (await response.json()).spaceIds, cacheControl: response.headers.get('cache-control') };
}

describe('publishable spaces route', () => {
  it('serves and caches a trusted list without reporting', async () => {
    mocks.listEditorSpaceIds.mockResolvedValue(['a', 'b']);

    expect(await get()).toEqual({ spaceIds: ['a', 'b'], cacheControl: 'public, max-age=300' });
    expect(mocks.reportEvent).not.toHaveBeenCalled();
  });

  it('keeps the last good list over an empty refresh, and does not store or cache the empty one', async () => {
    mocks.listEditorSpaceIds.mockResolvedValueOnce(['a', 'b']);
    await get();
    vi.advanceTimersByTime(TTL_MS + 1);
    mocks.listEditorSpaceIds.mockResolvedValueOnce([]);

    expect(await get()).toEqual({ spaceIds: ['a', 'b'], cacheControl: 'no-store' });
    expect(mocks.reportEvent).toHaveBeenCalledWith({
      name: 'debate-publishable-spaces-suspect',
      level: 'warning',
      tags: { suspect: 'empty' },
      extra: { suspect: 'empty', refreshedCount: 0, lastGoodCount: 2, servedKept: true },
    });

    // Not stored: once the backoff passes, the next request refetches and still serves the kept list.
    vi.advanceTimersByTime(30_000);
    mocks.listEditorSpaceIds.mockResolvedValueOnce([]);
    expect((await get()).spaceIds).toEqual(['a', 'b']);
    expect(mocks.listEditorSpaceIds).toHaveBeenCalledTimes(3);
  });

  // Nothing is stored while refreshes are untrusted, so without a backoff every request would query.
  it('waits 30s before querying again after an untrusted refresh, however busy', async () => {
    mocks.listEditorSpaceIds.mockResolvedValue([]);
    await get();

    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(5_000);
      expect((await get()).spaceIds).toBeNull();
    }
    expect(mocks.listEditorSpaceIds).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(5_000);
    await get();
    expect(mocks.listEditorSpaceIds).toHaveBeenCalledTimes(2);
  });

  it('answers unknown on a cold instance whose first refresh is empty, as an error', async () => {
    mocks.listEditorSpaceIds.mockResolvedValue([]);

    expect(await get()).toEqual({ spaceIds: null, cacheControl: 'no-store' });
    expect(mocks.reportEvent).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'error', extra: expect.objectContaining({ servedKept: false }) })
    );
  });

  it('keeps the last good list over a sharp drop', async () => {
    mocks.listEditorSpaceIds.mockResolvedValueOnce(['a', 'b', 'c', 'd', 'e', 'f']);
    await get();
    vi.advanceTimersByTime(TTL_MS + 1);
    mocks.listEditorSpaceIds.mockResolvedValueOnce(['a']);

    expect((await get()).spaceIds).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(mocks.reportEvent).toHaveBeenCalledWith(expect.objectContaining({ tags: { suspect: 'sharp-drop' } }));
  });

  // A suspect answer is refetched per request; an event per visit would spend the quota.
  it('reports at most once a minute', async () => {
    mocks.listEditorSpaceIds.mockResolvedValue([]);

    await get();
    await get();
    expect(mocks.reportEvent).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    await get();
    expect(mocks.reportEvent).toHaveBeenCalledTimes(2);
  });

  it('accepts an empty list after 6h of empty refreshes, and a non-empty one restarts the clock', async () => {
    mocks.listEditorSpaceIds.mockResolvedValue([]);
    expect((await get()).spaceIds).toBeNull();

    vi.advanceTimersByTime(6 * 60 * 60_000 - 1);
    expect((await get()).spaceIds).toBeNull();

    vi.advanceTimersByTime(30_000);
    expect(await get()).toEqual({ spaceIds: [], cacheControl: 'public, max-age=300' });

    // A list in between resets the run, so a later empty refresh is suspect again.
    vi.advanceTimersByTime(TTL_MS + 1);
    mocks.listEditorSpaceIds.mockResolvedValueOnce(['a']);
    expect((await get()).spaceIds).toEqual(['a']);
    vi.advanceTimersByTime(TTL_MS + 1);
    expect(await get()).toEqual({ spaceIds: ['a'], cacheControl: 'no-store' });
  });

  it('recovers once a trusted list comes back', async () => {
    mocks.listEditorSpaceIds.mockResolvedValueOnce([]);
    await get();
    vi.advanceTimersByTime(30_000);
    mocks.listEditorSpaceIds.mockResolvedValueOnce(['a']);

    expect(await get()).toEqual({ spaceIds: ['a'], cacheControl: 'public, max-age=300' });
  });
});
