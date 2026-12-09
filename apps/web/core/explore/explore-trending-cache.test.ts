import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';

import {
  TRENDING_FRESH_MS,
  type TrendingStore,
  readExploreTrendingTopics,
  resetExploreTrendingCacheForTests,
} from './explore-trending-cache';
import type { ExploreTrendingTopic } from './explore-trending-topics';

const mocks = vi.hoisted(() => ({ compute: vi.fn() }));

vi.mock('./explore-trending-topics', async importOriginal => ({
  ...(await importOriginal<typeof import('./explore-trending-topics')>()),
  computeExploreTrendingTopics: (args: unknown) => mocks.compute(args),
}));

const browse = { featured: [], editorOf: [], memberOf: [] } as unknown as BrowseSidebarData;
const SCOPE = ['a', 'b'];
const topic = (id: string): ExploreTrendingTopic => ({ id, name: id, spaceId: 'a', imageUrl: null });

function memoryStore(initial?: unknown) {
  const values = new Map<string, unknown>(initial === undefined ? [] : [['explore:trending:v2', initial]]);
  const store: TrendingStore & { writes: string[] } = {
    writes: [],
    read: vi.fn(async (key: string) => values.get(key) ?? null),
    write: vi.fn(async (key: string, value: string) => {
      store.writes.push(value);
      values.set(key, value);
    }),
  };
  return store;
}

const read = (budgetMs?: number) => readExploreTrendingTopics({ browse, scopeSpaceIds: SCOPE, budgetMs });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
  mocks.compute.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('readExploreTrendingTopics', () => {
  it('answers a fresh shared copy without computing, then from its own copy', async () => {
    const store = memoryStore(JSON.stringify({ asOfMs: Date.now(), scopeKey: 'a,b', topics: [topic('kept')] }));
    resetExploreTrendingCacheForTests(store);

    expect(await read()).toEqual([topic('kept')]);
    expect(await read()).toEqual([topic('kept')]);
    expect(mocks.compute).not.toHaveBeenCalled();
    expect(store.read).toHaveBeenCalledTimes(1);
  });

  it('serves a stale copy at once and refreshes it after the response', async () => {
    const stale = Date.now() - TRENDING_FRESH_MS - 1;
    const store = memoryStore({ asOfMs: stale, scopeKey: 'a,b', topics: [topic('old')] });
    resetExploreTrendingCacheForTests(store);
    mocks.compute.mockResolvedValue([topic('new')]);

    expect(await read()).toEqual([topic('old')]);
    await flush();
    expect(mocks.compute).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.writes[0]!).topics).toEqual([topic('new')]);
    expect(await read()).toEqual([topic('new')]);
  });

  it('refreshes a copy made for another featured list', async () => {
    resetExploreTrendingCacheForTests(memoryStore({ asOfMs: Date.now(), scopeKey: 'x', topics: [topic('old')] }));
    mocks.compute.mockResolvedValue([topic('new')]);

    expect(await read()).toEqual([topic('old')]);
    await flush();
    expect(mocks.compute).toHaveBeenCalledTimes(1);
  });

  it('takes a fresh copy another instance shared instead of reading gaia again', async () => {
    const store = memoryStore();
    const stale = { asOfMs: Date.now() - TRENDING_FRESH_MS - 1, scopeKey: 'a,b', topics: [topic('old')] };
    const shared = { asOfMs: Date.now(), scopeKey: 'a,b', topics: [topic('shared')] };
    // This instance's first read finds a stale copy; by its refresh another instance has shared a fresh one.
    vi.mocked(store.read).mockResolvedValueOnce(stale).mockResolvedValueOnce(shared);
    resetExploreTrendingCacheForTests(store);

    expect(await read()).toEqual([topic('old')]);
    await flush();
    expect(mocks.compute).not.toHaveBeenCalled();
    expect(store.writes).toHaveLength(0);
    expect(await read()).toEqual([topic('shared')]);
  });

  it('stays inside its budget when the shared store never answers', async () => {
    const store = memoryStore();
    vi.mocked(store.read).mockReturnValue(new Promise(() => {}));
    resetExploreTrendingCacheForTests(store);
    mocks.compute.mockResolvedValue([topic('computed')]);

    const started = Date.now();
    expect(await read(800)).toEqual([topic('computed')]);
    expect(Date.now() - started).toBeLessThan(800);
  });

  it('computes on a cold miss within the budget, and shares what it found', async () => {
    const store = memoryStore();
    resetExploreTrendingCacheForTests(store);
    mocks.compute.mockResolvedValue([topic('fresh')]);

    expect(await read()).toEqual([topic('fresh')]);
    expect(store.writes).toHaveLength(1);
  });

  it('answers null past the budget, and the computation finishes for the next request', async () => {
    resetExploreTrendingCacheForTests(memoryStore());
    let finish!: (topics: ExploreTrendingTopic[]) => void;
    mocks.compute.mockReturnValue(new Promise<ExploreTrendingTopic[]>(resolve => (finish = resolve)));

    expect(await read(20)).toBeNull();
    finish([topic('late')]);
    await flush();
    expect(await read(20)).toEqual([topic('late')]);
    expect(mocks.compute).toHaveBeenCalledTimes(1);
  });

  it('runs one computation at a time', async () => {
    resetExploreTrendingCacheForTests(null);
    let finish!: (topics: ExploreTrendingTopic[]) => void;
    mocks.compute.mockReturnValue(new Promise<ExploreTrendingTopic[]>(resolve => (finish = resolve)));

    const first = read(50);
    const second = read(50);
    finish([topic('once')]);
    expect(await first).toEqual([topic('once')]);
    expect(await second).toEqual([topic('once')]);
    expect(mocks.compute).toHaveBeenCalledTimes(1);
  });

  it('answers null when the computation fails, and an unreadable record reads as nothing kept', async () => {
    resetExploreTrendingCacheForTests(memoryStore('{not json'));
    mocks.compute.mockRejectedValue(new Error('gaia down'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});

    expect(await read()).toBeNull();
    errors.mockRestore();
  });
});
