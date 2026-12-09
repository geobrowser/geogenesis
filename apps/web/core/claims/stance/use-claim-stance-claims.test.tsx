import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';

import * as React from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TEMPLATE_ONTOLOGY } from '~/core/templates/ontology';

import { type ClaimStancePage, type ClaimStanceSide, idsKey } from './claim-stance-query';
import { keepWhileRescoping, useClaimStanceClaims, useClaimStanceCounts } from './use-claim-stance-claims';

const CLAIM = 'cccccccccccccccccccccccccccccccc';
const PAGE = '11111111111111111111111111111111';

const mocks = vi.hoisted(() => ({
  entity: null as unknown,
  viewerSpaceId: null as string | null,
  pages: [] as ClaimStancePage[],
  fetchPage: vi.fn(),
  fetchCounts: vi.fn(),
  /** What the indexer holds on each side: the counts answer is read from it by id. */
  indexed: { supporting: new Set<string>(), opposing: new Set<string>() },
}));

/** The counts request as the server answers it: incoming size, and how many known ids it holds. */
function answerFromIndex({ knownIds }: { knownIds: Record<ClaimStanceSide, string[]> }) {
  const side = (s: ClaimStanceSide) => ({
    incoming: mocks.indexed[s].size,
    overlap: knownIds[s].filter(id => mocks.indexed[s].has(id)).length,
  });
  return Promise.resolve({ supporting: side('supporting'), opposing: side('opposing') });
}

vi.mock('~/core/sync/use-store', () => ({
  useQueryEntity: ({ enabled }: { enabled?: boolean }) => ({
    entity: enabled === false ? null : mocks.entity,
    isLoading: false,
  }),
}));
vi.mock('~/core/templates/adapters/use-viewer-sources', () => ({
  useViewerSpaceId: () => mocks.viewerSpaceId,
}));
vi.mock('./claim-stance-query', async importOriginal => ({
  ...(await importOriginal<typeof import('./claim-stance-query')>()),
  fetchClaimStancePage: mocks.fetchPage,
  fetchClaimStanceCounts: mocks.fetchCounts,
}));

function row(id: string) {
  return { entityId: id, spaceId: PAGE, name: `Claim ${id}` };
}

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

let client: QueryClient;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.viewerSpaceId = null;
  mocks.entity = {
    id: CLAIM,
    relations: [
      {
        id: 'r1',
        type: { id: TEMPLATE_ONTOLOGY.SUPPORTED_BY_PROPERTY_ID, name: null },
        toEntity: { id: 'cur', name: 'Curated', value: 'cur' },
        spaceId: PAGE,
      },
    ],
  };
  mocks.pages = [
    { rows: [row('a'), row('cur'), row('b')], hasNextPage: true, endCursor: 'p1' },
    { rows: [row('b'), row('c'), row(CLAIM)], hasNextPage: false, endCursor: null },
  ];
  mocks.fetchPage.mockReset();
  mocks.fetchPage.mockImplementation(async ({ after }: { after: string | null }) => mocks.pages[after ? 1 : 0]);
  mocks.fetchCounts.mockReset();
  mocks.indexed = { supporting: new Set(['a', 'cur', 'b', 'c']), opposing: new Set() };
  mocks.fetchCounts.mockImplementation(answerFromIndex);
});

describe('useClaimStanceClaims', () => {
  it('lists curated rows first, then each page deduped against everything before it', async () => {
    const { result } = renderHook(
      () => useClaimStanceClaims({ claimId: CLAIM, spaceId: PAGE, side: 'supporting', pageSize: 3 }),
      { wrapper }
    );

    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(result.current.groups.map(group => group.map(r => r.entityId))).toEqual([['cur'], ['a', 'b']]);
    expect(result.current.totalCount).toBe(4);
    expect(mocks.fetchPage).toHaveBeenCalledWith(
      expect.objectContaining({ claimId: CLAIM, side: 'supporting', spaceIds: [PAGE], first: 3, after: null })
    );

    act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.groups).toHaveLength(3));
    // Page 2 repeats `b` (already on page 1) and the claim itself: neither is drawn again.
    expect(result.current.groups.map(group => group.map(r => r.entityId))).toEqual([['cur'], ['a', 'b'], ['c']]);
    expect(result.current.hasNextPage).toBe(false);
    expect(result.current.rows.map(r => r.entityId)).toEqual(['cur', 'a', 'b', 'c']);
  });

  it('asks for nothing while disabled (the Explore card before a vote or a See more tap)', async () => {
    const { result } = renderHook(
      () => useClaimStanceClaims({ claimId: CLAIM, spaceId: PAGE, side: 'opposing', pageSize: 3, enabled: false }),
      { wrapper }
    );
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(mocks.fetchPage).not.toHaveBeenCalled();
    expect(mocks.fetchCounts).not.toHaveBeenCalled();
    expect(result.current.totalCount).toBeNull();
  });

  it("scopes the list and the counts to the viewer's space too, and the counts subtract the same curated rows", async () => {
    mocks.viewerSpaceId = '22222222222222222222222222222222';
    const { result } = renderHook(() => useClaimStanceCounts({ claimId: CLAIM, spaceId: PAGE }), { wrapper });
    await waitFor(() => expect(result.current.supporting).toBe(4));
    expect(mocks.fetchCounts).toHaveBeenCalledWith(
      expect.objectContaining({
        spaceIds: [PAGE, '22222222222222222222222222222222'],
        knownIds: { supporting: ['cur'], opposing: [] },
      })
    );
  });
});

describe('when the viewer space arrives after the first fetch', () => {
  it('keeps the rows and the count on screen while it refetches with the wider scope', async () => {
    let release: (page: ClaimStancePage) => void = () => {};
    const { result, rerender } = renderHook(
      () => useClaimStanceClaims({ claimId: CLAIM, spaceId: PAGE, side: 'supporting', pageSize: 3 }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.status).toBe('success'));
    expect(result.current.totalCount).toBe(4);

    mocks.fetchPage.mockImplementation(() => new Promise<ClaimStancePage>(resolve => (release = resolve)));
    mocks.fetchCounts.mockImplementation(() => new Promise(() => {}));
    mocks.viewerSpaceId = '22222222222222222222222222222222';
    rerender();

    await waitFor(() =>
      expect(mocks.fetchPage).toHaveBeenLastCalledWith(
        expect.objectContaining({ spaceIds: [PAGE, '22222222222222222222222222222222'] })
      )
    );
    // Still the first answer, not the skeleton and no blank count.
    expect(result.current.status).toBe('success');
    expect(result.current.rows.map(r => r.entityId)).toEqual(['cur', 'a', 'b']);
    expect(result.current.totalCount).toBe(4);
    // A placeholder's cursor belongs to the old scope: no next page is asked for from it.
    const calls = mocks.fetchPage.mock.calls.length;
    act(() => result.current.fetchNextPage());
    expect(mocks.fetchPage.mock.calls.length).toBe(calls);

    await act(async () => release({ rows: [row('v')], hasNextPage: false, endCursor: null }));
    await waitFor(() => expect(result.current.rows.map(r => r.entityId)).toEqual(['cur', 'v']));
  });

  it("never shows another claim's rows while a new claim loads", () => {
    expect(
      keepWhileRescoping(['claim-stance', 'claims', 'other', 'x', 'supporting', 20])('prev', {
        queryKey: ['claim-stance', 'claims', 'mine', 'y', 'supporting', 20],
      })
    ).toBeUndefined();
    expect(
      keepWhileRescoping(['claim-stance', 'claims', 'mine', 'x', 'opposing', 20])('prev', {
        queryKey: ['claim-stance', 'claims', 'mine', 'y', 'supporting', 20],
      })
    ).toBeUndefined();
    expect(
      keepWhileRescoping(['claim-stance', 'claims', 'mine', 'x', 'supporting', 20])('prev', {
        queryKey: ['claim-stance', 'claims', 'mine', 'y', 'supporting', 20],
      })
    ).toBe('prev');
  });
});

describe("counting this session's adds (extraIds)", () => {
  const NONE = { supporting: [] as string[], opposing: [] as string[] };
  const withAdds = (...ids: string[]) => ({ supporting: ids, opposing: [] as string[] });

  function renderCounts(extraIds = NONE) {
    return renderHook(
      (props: { extraIds: { supporting: string[]; opposing: string[] } }) =>
        useClaimStanceCounts({ claimId: CLAIM, spaceId: PAGE, extraIds: props.extraIds }),
      { wrapper, initialProps: { extraIds } }
    );
  }

  /** The page re-reads the counts (refetchPageLists after a publish). */
  async function refetch() {
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['claim-stance'] });
      // TanStack notifies observers on a timer: let the new answer render before asserting on it.
      await new Promise(resolve => setTimeout(resolve, 0));
    });
  }

  beforeEach(() => {
    // 5 incoming claims, the curated row among them.
    mocks.indexed.supporting = new Set(['a', 'cur', 'b', 'c', 'd']);
  });

  it('counts a published add before the indexer has it, and once after', async () => {
    const { result, rerender } = renderCounts();
    await waitFor(() => expect(result.current.supporting).toBe(5));

    rerender({ extraIds: withAdds('new') });
    await waitFor(() => expect(mocks.fetchCounts).toHaveBeenCalledTimes(2));
    expect(result.current.supporting).toBe(6);

    mocks.indexed.supporting.add('new');
    await refetch();
    expect(result.current.supporting).toBe(6);
  });

  it('keeps counting a second add while the indexer has only the first', async () => {
    const { result } = renderCounts(withAdds('a1', 'a2'));
    await waitFor(() => expect(result.current.supporting).toBe(7));

    mocks.indexed.supporting.add('a1');
    await refetch();
    expect(result.current.supporting).toBe(7);

    mocks.indexed.supporting.add('a2');
    await refetch();
    expect(result.current.supporting).toBe(7);
  });

  it('counts an add made before the counts first loaded once, before and after indexing', async () => {
    let release = () => {};
    mocks.fetchCounts.mockImplementationOnce(
      (args: Parameters<typeof answerFromIndex>[0]) =>
        new Promise(resolve => (release = () => resolve(answerFromIndex(args))))
    );
    const { result, rerender } = renderCounts();
    expect(result.current.supporting).toBeNull();

    rerender({ extraIds: withAdds('new') });
    await waitFor(() => expect(result.current.supporting).toBe(6));
    await act(async () => release());

    mocks.indexed.supporting.add('new');
    await refetch();
    expect(result.current.supporting).toBe(6);
  });

  it("counts someone else's claim that is indexed before ours as well as ours", async () => {
    const { result } = renderCounts(withAdds('new'));
    await waitFor(() => expect(result.current.supporting).toBe(6));

    mocks.indexed.supporting.add('someone-elses');
    await refetch();
    expect(result.current.supporting).toBe(7);

    mocks.indexed.supporting.add('new');
    await refetch();
    expect(result.current.supporting).toBe(7);
  });

  it('counts an add once when another claim leaves the side after the add was indexed', async () => {
    mocks.indexed.supporting.add('new');
    const { result } = renderCounts(withAdds('new'));
    await waitFor(() => expect(result.current.supporting).toBe(6));

    mocks.indexed.supporting.delete('a');
    await refetch();
    expect(result.current.supporting).toBe(5);
  });

  it('shows the add on the previous answer while the re-keyed request is in flight', async () => {
    const { result, rerender } = renderCounts();
    await waitFor(() => expect(result.current.supporting).toBe(5));

    mocks.fetchCounts.mockImplementation(() => new Promise(() => {}));
    rerender({ extraIds: withAdds('new') });
    await waitFor(() => expect(mocks.fetchCounts).toHaveBeenCalledTimes(2));
    expect(result.current.supporting).toBe(6);
    expect(result.current.opposing).toBe(0);
  });

  it('borrows a previous answer across a known-ids change, never across another claim', () => {
    const prior = { queryKey: ['claim-stance', 'counts', 'mine', 'x', 'cur', ''] };
    expect(keepWhileRescoping(['claim-stance', 'counts', 'mine', 'x', 'cur,new', ''], [4, 5])('prev', prior)).toBe(
      'prev'
    );
    expect(
      keepWhileRescoping(['claim-stance', 'counts', 'other', 'x', 'cur,new', ''], [4, 5])('prev', prior)
    ).toBeUndefined();
    // The list key keeps side and page size at those places: by default they never borrow.
    expect(
      keepWhileRescoping(['claim-stance', 'claims', 'mine', 'x', 'opposing', 20])('prev', {
        queryKey: ['claim-stance', 'claims', 'mine', 'x', 'supporting', 20],
      })
    ).toBeUndefined();
  });

  it('counts a curated row that is also a session add once', async () => {
    mocks.indexed.supporting.delete('cur');
    const { result } = renderCounts(withAdds('cur', 'new'));
    // 4 incoming + curated 'cur' + the add 'new', each once.
    await waitFor(() => expect(result.current.supporting).toBe(6));
    expect(mocks.fetchCounts).toHaveBeenLastCalledWith(
      expect.objectContaining({ knownIds: { supporting: ['cur', 'new'], opposing: [] } })
    );
  });

  it("keeps today's key and request for a call without extra ids (the Explore card)", async () => {
    const { result } = renderHook(() => useClaimStanceCounts({ claimId: CLAIM, spaceId: PAGE }), { wrapper });
    await waitFor(() => expect(result.current.supporting).toBe(5));
    expect(
      client
        .getQueryCache()
        .getAll()
        .map(query => query.queryKey)
    ).toEqual([['claim-stance', 'counts', CLAIM, idsKey([PAGE]), idsKey(['cur']), '']]);
    expect(mocks.fetchCounts).toHaveBeenCalledWith(
      expect.objectContaining({ knownIds: { supporting: ['cur'], opposing: [] } })
    );
  });

  it('makes one counts request for the list and the tabs when both get the same extra ids', async () => {
    const extraIds = withAdds('new');
    const { result } = renderHook(
      () => ({
        list: useClaimStanceClaims({ claimId: CLAIM, spaceId: PAGE, side: 'supporting', extraIds }),
        counts: useClaimStanceCounts({ claimId: CLAIM, spaceId: PAGE, extraIds }),
      }),
      { wrapper }
    );
    await waitFor(() => expect(result.current.counts.supporting).toBe(6));
    expect(result.current.list.totalCount).toBe(6);
    expect(mocks.fetchCounts).toHaveBeenCalledTimes(1);
  });
});
