import { Effect } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const restFetch = vi.hoisted(() => vi.fn());

vi.mock('../rest', async importOriginal => ({
  ...(await importOriginal<typeof import('../rest')>()),
  restFetch,
}));

vi.mock('~/core/environment', () => ({ Environment: { getConfig: () => ({ api: 'https://api.test' }) } }));

const { fetchProfilesBySpaceIds } = await import('./fetch-profile');

const spaceId = (n: number) => n.toString(16).padStart(32, '0');
const ids = (count: number) => Array.from({ length: count }, (_, i) => spaceId(i + 1));

const apiProfile = (id: string) => ({ spaceId: id, entityId: `e-${id}`, name: `Name ${id}`, avatarUrl: null, address: '0x1' });

const sentBatches = () =>
  restFetch.mock.calls.map(([options]) => (options as { body: { spaceIds: string[] } }).body.spaceIds);

beforeEach(() => {
  restFetch.mockReset();
  restFetch.mockImplementation((options: { body: { spaceIds: string[] } }) =>
    Effect.succeed({ profiles: options.body.spaceIds.map(apiProfile) })
  );
});

describe('fetchProfilesBySpaceIds batching', () => {
  it('sends 100 ids in one request', async () => {
    const input = ids(100);

    const profiles = await Effect.runPromise(fetchProfilesBySpaceIds(input));

    expect(sentBatches().map(batch => batch.length)).toEqual([100]);
    expect(profiles.map(p => p.name)).toEqual(input.map(id => `Name ${id}`));
  });

  it('splits 101 ids into two requests and keeps input order', async () => {
    const input = ids(101);

    const profiles = await Effect.runPromise(fetchProfilesBySpaceIds(input));

    expect(sentBatches().map(batch => batch.length)).toEqual([100, 1]);
    expect(profiles.map(p => p.name)).toEqual(input.map(id => `Name ${id}`));
  });

  it('falls back only for the ids in the request that failed', async () => {
    const input = ids(101);
    const failedId = input[100];
    restFetch.mockImplementation((options: { body: { spaceIds: string[] } }) =>
      options.body.spaceIds.includes(failedId)
        ? Effect.fail(new Error('boom'))
        : Effect.succeed({ profiles: options.body.spaceIds.map(apiProfile) })
    );

    const profiles = await Effect.runPromise(fetchProfilesBySpaceIds(input));

    expect(profiles).toHaveLength(101);
    expect(profiles.slice(0, 100).every(p => p.name !== null)).toBe(true);
    expect(profiles[100]?.name).toBeNull();
    expect(profiles[100]?.spaceId).toBe(failedId);
  });

  it('never sends a malformed id, so the valid ids in its request still resolve', async () => {
    const [first, second] = ids(2);

    const profiles = await Effect.runPromise(fetchProfilesBySpaceIds([first, 'not-a-space', second]));

    expect(sentBatches()).toEqual([[first, second]]);
    expect(profiles.map(p => p.name)).toEqual([`Name ${first}`, null, `Name ${second}`]);
    expect(profiles[1]?.spaceId).toBe('not-a-space');
  });

  it('keeps duplicates in the result but sends each space once, whatever its spelling', async () => {
    const bare = spaceId(1);
    const dashed = `${bare.slice(0, 8)}-${bare.slice(8, 12)}-${bare.slice(12, 16)}-${bare.slice(16, 20)}-${bare.slice(20)}`;

    const profiles = await Effect.runPromise(fetchProfilesBySpaceIds([bare, dashed, bare]));

    expect(sentBatches()).toEqual([[bare]]);
    expect(profiles.map(p => p.name)).toEqual([`Name ${bare}`, `Name ${bare}`, `Name ${bare}`]);
  });
});
