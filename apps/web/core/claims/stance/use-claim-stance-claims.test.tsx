import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';

import * as React from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TEMPLATE_ONTOLOGY } from '~/core/templates/ontology';

import type { ClaimStancePage } from './claim-stance-query';
import { keepWhileRescoping, useClaimStanceClaims, useClaimStanceCounts } from './use-claim-stance-claims';

const CLAIM = 'cccccccccccccccccccccccccccccccc';
const PAGE = '11111111111111111111111111111111';

const mocks = vi.hoisted(() => ({
  entity: null as unknown,
  viewerSpaceId: null as string | null,
  pages: [] as ClaimStancePage[],
  fetchPage: vi.fn(),
  fetchCounts: vi.fn(),
}));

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
  mocks.fetchCounts.mockResolvedValue({ supporting: 4, opposing: 0 });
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
        curatedIds: { supporting: ['cur'], opposing: [] },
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

  it('never shows another claim\'s rows while a new claim loads', () => {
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
