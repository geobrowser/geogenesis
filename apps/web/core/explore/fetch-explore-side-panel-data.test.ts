import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeaturedRanking } from '~/core/io/subgraph/fetch-featured-rankings';

const fetchFeaturedRankingsMock = vi.fn();
const readWalletSessionMock = vi.fn();
const resolveMemberSpaceMock = vi.fn();
const governanceMock = vi.fn();
const featuredSpacesMock = vi.fn();
const peekFeaturedSpacesMock = vi.fn();

vi.mock('~/core/auth/server/wallet-session', () => ({
  readWalletSession: () => readWalletSessionMock(),
}));
vi.mock('~/core/browse/resolve-member-space-from-wallet', () => ({
  resolveMemberSpaceFromWalletSafe: (...args: unknown[]) => resolveMemberSpaceMock(...args),
}));
vi.mock('~/core/community-calls/fetch-community-calls', () => ({
  fetchCommunityCallsForExplore: async () => [],
}));
vi.mock('~/core/io/subgraph/fetch-featured-spaces', () => ({
  fetchFeaturedSpacesShared: () => featuredSpacesMock(),
  peekLastFeaturedSpaces: () => peekFeaturedSpacesMock(),
}));
vi.mock('~/core/io/subgraph/fetch-proposed-members', () => ({
  fetchActiveMemberRequest: async () => null,
}));
vi.mock('~/app/home/governance-home-space-ids', () => ({
  getGovernanceHomeSpaceContext: (...args: unknown[]) => governanceMock(...args),
}));
vi.mock('~/core/io/subgraph/fetch-featured-rankings', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/io/subgraph/fetch-featured-rankings')>()),
  fetchFeaturedRankings: (...args: unknown[]) => fetchFeaturedRankingsMock(...args),
}));

const FEATURED_SPACE = '52c7ae149838b6d47ce0f3b2a5974546';
const MEMBER_SPACE = '904bea0168f34ae9a27426316acbb73f';
const EDITOR_SPACE = '12197ff1db6496c2e817149a7413f7c9';

const ranking = (blockEntityId: string, spaceId: string) => ({ blockEntityId, spaceId }) as FeaturedRanking;

// Fresh module per test: the shared rankings caches live at module scope.
async function loadModule() {
  vi.resetModules();
  return import('./fetch-explore-side-panel-data');
}

async function load() {
  const { fetchExploreSidePanelData } = await loadModule();
  return fetchExploreSidePanelData();
}

describe('fetchExploreSidePanelData featured rankings', () => {
  // The first import transforms the module graph; keep that out of the per-test timeout.
  beforeAll(async () => {
    await import('./fetch-explore-side-panel-data');
  }, 30_000);

  beforeEach(() => {
    fetchFeaturedRankingsMock.mockReset();
    readWalletSessionMock.mockReset();
    resolveMemberSpaceMock.mockReset();
    governanceMock.mockReset();
    featuredSpacesMock.mockReset();
    featuredSpacesMock.mockResolvedValue([{ spaceId: FEATURED_SPACE }]);
    peekFeaturedSpacesMock.mockReset();
    peekFeaturedSpacesMock.mockReturnValue(null);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('scopes rankings to the featured spaces when signed out', async () => {
    readWalletSessionMock.mockResolvedValue(null);
    fetchFeaturedRankingsMock.mockResolvedValue([ranking('b'.repeat(32), FEATURED_SPACE)]);

    const data = await load();

    expect(fetchFeaturedRankingsMock).toHaveBeenCalledTimes(1);
    expect(fetchFeaturedRankingsMock).toHaveBeenCalledWith([FEATURED_SPACE], { reportCap: true });
    expect(data.featuredRankings.map(r => r.blockEntityId)).toEqual(['b'.repeat(32)]);
  });

  it("adds the reader's own spaces in a separate fetch and merges the results", async () => {
    readWalletSessionMock.mockResolvedValue({ address: '0xabc' });
    resolveMemberSpaceMock.mockResolvedValue(MEMBER_SPACE);
    governanceMock.mockResolvedValue({ editorIds: [EDITOR_SPACE, FEATURED_SPACE], myProposalSpaceIds: [] });
    fetchFeaturedRankingsMock.mockImplementation(async (spaceIds: string[]) =>
      spaceIds.includes(FEATURED_SPACE)
        ? [ranking('c'.repeat(32), FEATURED_SPACE)]
        : [ranking('a'.repeat(32), MEMBER_SPACE)]
    );

    const data = await load();

    expect(fetchFeaturedRankingsMock).toHaveBeenCalledWith([FEATURED_SPACE], { reportCap: true });
    // Featured spaces are already covered by the shared fetch.
    expect(fetchFeaturedRankingsMock).toHaveBeenCalledWith([EDITOR_SPACE, MEMBER_SPACE], {});
    // Featured first; the reader's own fill leftover slots.
    expect(data.featuredRankings.map(r => r.blockEntityId)).toEqual(['c'.repeat(32), 'a'.repeat(32)]);
  });

  it('keeps the featured rankings when the reader fetch fails', async () => {
    readWalletSessionMock.mockResolvedValue({ address: '0xabc' });
    resolveMemberSpaceMock.mockResolvedValue(MEMBER_SPACE);
    governanceMock.mockResolvedValue(null);
    fetchFeaturedRankingsMock.mockImplementation(async (spaceIds: string[]) => {
      if (spaceIds.includes(MEMBER_SPACE)) throw new Error('down');
      return [ranking('c'.repeat(32), FEATURED_SPACE)];
    });

    const data = await load();

    expect(data.featuredRankings.map(r => r.blockEntityId)).toEqual(['c'.repeat(32)]);
  });

  it('starts rankings from the last walked list without waiting on a refreshing walk', async () => {
    readWalletSessionMock.mockResolvedValue(null);
    peekFeaturedSpacesMock.mockReturnValue([{ spaceId: EDITOR_SPACE }]);
    let finishWalk: (spaces: { spaceId: string }[]) => void = () => {};
    featuredSpacesMock.mockReturnValue(new Promise(resolve => (finishWalk = resolve)));
    fetchFeaturedRankingsMock.mockResolvedValue([ranking('e'.repeat(32), EDITOR_SPACE)]);

    const pending = load();
    await vi.waitFor(() => expect(fetchFeaturedRankingsMock).toHaveBeenCalledWith([EDITOR_SPACE], { reportCap: true }));
    finishWalk([{ spaceId: FEATURED_SPACE }]);

    // The refreshed walk dropped that space, so its rankings are not shown.
    expect((await pending).featuredRankings).toEqual([]);
  });

  it('keeps one cache entry per display order of the same spaces', async () => {
    const { fetchExploreSidePanelData } = await loadModule();
    readWalletSessionMock.mockResolvedValue(null);
    fetchFeaturedRankingsMock.mockResolvedValue([]);

    featuredSpacesMock.mockResolvedValue([{ spaceId: FEATURED_SPACE }, { spaceId: EDITOR_SPACE }]);
    await fetchExploreSidePanelData();
    featuredSpacesMock.mockResolvedValue([{ spaceId: EDITOR_SPACE }, { spaceId: FEATURED_SPACE }]);
    await fetchExploreSidePanelData();

    expect(fetchFeaturedRankingsMock.mock.calls.map(([ids]) => ids)).toEqual([
      [FEATURED_SPACE, EDITOR_SPACE],
      [EDITOR_SPACE, FEATURED_SPACE],
    ]);
  });

  it('resolves the rest of the panel with no rankings when rankings are slow', async () => {
    const { fetchExploreSidePanelData, RANKINGS_BUDGET_MS } = await loadModule();
    vi.useFakeTimers();
    readWalletSessionMock.mockResolvedValue(null);
    fetchFeaturedRankingsMock.mockReturnValue(new Promise(() => {}));

    const pending = fetchExploreSidePanelData();
    await vi.advanceTimersByTimeAsync(RANKINGS_BUDGET_MS);
    const data = await pending;

    expect(data.featuredRankings).toEqual([]);
    expect(data.featuredSpaces).toEqual([{ spaceId: FEATURED_SPACE }]);
  });
});
