import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from './route';

const mocks = vi.hoisted(() => ({
  context: vi.fn(),
  inserts: vi.fn(),
}));

vi.mock('~/core/explore/resolve-explore-feed-request-context', () => ({
  resolveExploreFeedRequestContext: (...args: unknown[]) => mocks.context(...args),
}));
vi.mock('~/core/explore/fetch-explore-inserts', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/explore/fetch-explore-inserts')>()),
  fetchExploreInserts: (args: unknown) => mocks.inserts(args),
}));

const SPACE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const browse = {
  featured: [{ id: SPACE, name: 'A', image: null }],
  editorOf: [],
  memberOf: [],
  documentationImage: null,
  personalSpaceId: null,
};

beforeEach(() => {
  mocks.context.mockReset();
  mocks.context.mockResolvedValue({
    browse,
    memberOrEditorSpaceIds: [],
    walletAddress: null,
    personalMemberSpaceId: null,
  });
  mocks.inserts.mockReset();
  mocks.inserts.mockResolvedValue({ claims: [], topics: [], nextCursor: 'x1.s.12', partial: false });
});

const get = (query: string, headers: Record<string, string> = {}) =>
  GET(new Request(`https://example.com/api/explore/feed/inserts?${query}`, { headers }));
const sent = () => mocks.inserts.mock.calls[0]![0] as Record<string, unknown>;

describe('GET /api/explore/feed/inserts', () => {
  it('resolves the anonymous scope whatever cookie arrives, and lets the CDN keep the answer', async () => {
    const response = await get('sort=best', { cookie: 'geo-wallet=0xabc' });
    expect(mocks.context).toHaveBeenCalledWith(undefined, { anonymous: true });
    expect(response.headers.get('cache-control')).toBe('public, s-maxage=60, stale-while-revalidate=600');
    expect(await response.json()).toEqual({ claims: [], topics: [], nextCursor: 'x1.s.12', partial: false });
  });

  it('keeps a partial answer only briefly', async () => {
    mocks.inserts.mockResolvedValue({ claims: [], topics: [], nextCursor: 'x1.s.0', partial: true });
    const response = await get('sort=best');
    expect(response.headers.get('cache-control')).toBe('public, s-maxage=5');
  });

  it('serves For you readers Best, and drops a range anywhere but Top', async () => {
    await get('sort=for-you&time=week');
    expect(sent()).toMatchObject({ sort: 'best', time: 'all' });
    mocks.inserts.mockClear();
    await get('sort=top&time=week');
    expect(sent()).toMatchObject({ sort: 'top', time: 'week' });
  });

  it('narrows to a visible tab space, ignores one it cannot see, and decodes the cursor', async () => {
    await get(`sort=new&spaceIds=${SPACE}&cursor=x1.-.24`);
    expect(sent()).toMatchObject({
      sort: 'new',
      spaceFilterIds: [SPACE],
      cursor: { claims: { ended: true }, topics: { ended: false, offset: 24 } },
    });
    mocks.inserts.mockClear();
    await get('sort=new&spaceIds=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    expect(sent()).toMatchObject({ spaceFilterIds: null });
  });

  it('serves the Topics format the topic stream alone, a full page at a time', async () => {
    await get('sort=best&only=topics&cursor=x1.s.12');
    expect(sent()).toMatchObject({
      cursor: { claims: { ended: true }, topics: { ended: false, offset: 12 } },
      topicsPerPage: 22,
    });
    mocks.inserts.mockClear();
    await get('sort=best&cursor=x1.s.12');
    expect(sent()).toMatchObject({ cursor: { claims: { ended: false, cursor: null } }, topicsPerPage: undefined });
  });

  it('answers 503, never cached, when the Featured read failed and left no scope', async () => {
    mocks.context.mockResolvedValue({
      browse: { ...browse, featured: [], featuredError: true },
      memberOrEditorSpaceIds: [],
      walletAddress: null,
      personalMemberSpaceId: null,
    });
    const response = await get('sort=best');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(mocks.inserts).not.toHaveBeenCalled();
  });

  it('answers 503, never cached, when the scope cannot be built', async () => {
    mocks.context.mockRejectedValue(new Error('graph down'));
    const response = await get('sort=best');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});
