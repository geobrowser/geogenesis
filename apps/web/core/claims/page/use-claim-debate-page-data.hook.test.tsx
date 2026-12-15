import { renderHook } from '@testing-library/react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import type { ExploreFeedRow } from '~/core/explore/explore-card-item';

import { useClaimDebatePageData } from './use-claim-debate-page-data';

const CLAIM = 'cccccccccccccccccccccccccccccccc';
const SPACE = '11111111111111111111111111111111';

function debate(id: string): ExploreFeedRow {
  return {
    entityId: id,
    spaceId: SPACE,
    types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }],
    createdAtSec: 0,
    title: id,
    description: null,
    imageUrl: null,
    recordingUrls: [],
    debateVideoUrls: [],
    debateClaim: { entityId: CLAIM, name: 'Claim' },
    commentCount: 0,
    isMemberOrEditor: false,
  };
}

const D1 = 'd1d1d1d1d1d1d1d1d1d1d1d1d1d1d1d1';
const D2 = 'd2d2d2d2d2d2d2d2d2d2d2d2d2d2d2d2';
const D3 = 'd3d3d3d3d3d3d3d3d3d3d3d3d3d3d3d3';

const mocks = vi.hoisted(() => ({ debateRows: [] as unknown[] }));

vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: undefined, isLoading: false, isError: false }),
}));
vi.mock('~/core/sync/use-store', () => ({
  useQueryEntity: () => ({ entity: { name: 'Claim' }, isLoading: false }),
}));
vi.mock('~/core/claims/browse/use-claim-record', () => ({
  useClaimRecord: () => ({ debateRows: mocks.debateRows, debatesLoading: false }),
}));
vi.mock('~/core/hooks/use-space-labels', () => ({
  useSpaceLabels: () => ({ labelsById: new Map() }),
  spaceLabel: () => undefined,
}));
vi.mock('~/core/profile/explore-rows-by-ids', () => ({ fetchExploreRowsByIds: vi.fn() }));

function leftId(result: { current: ReturnType<typeof useClaimDebatePageData> }) {
  return result.current.left?.item.entityId;
}

describe('useClaimDebatePageData left debate without ?debate=', () => {
  beforeEach(() => {
    mocks.debateRows = [debate(D1), debate(D2)];
  });

  it('keeps the first pick when a refetch reorders Best', () => {
    const { result, rerender } = renderHook(() =>
      useClaimDebatePageData({ claimId: CLAIM, spaceId: SPACE, requestedDebateId: null })
    );
    expect(leftId(result)).toBe(D1);

    mocks.debateRows = [debate(D2), debate(D1)];
    rerender();
    expect(leftId(result)).toBe(D1);
  });

  it('moves to the new best when the picked debate drops out of the data', () => {
    const { result, rerender } = renderHook(() =>
      useClaimDebatePageData({ claimId: CLAIM, spaceId: SPACE, requestedDebateId: null })
    );
    expect(leftId(result)).toBe(D1);

    mocks.debateRows = [debate(D3), debate(D2)];
    rerender();
    expect(leftId(result)).toBe(D3);

    // ...and then holds that one in turn.
    mocks.debateRows = [debate(D2), debate(D3)];
    rerender();
    expect(leftId(result)).toBe(D3);
  });
});

describe('useClaimDebatePageData with a same-page ?debate= swap', () => {
  beforeEach(() => {
    mocks.debateRows = [debate(D1), debate(D2), debate(D3)];
  });

  // GEO-3974 round 8: a Related debates card adds `?debate=` on this same page; Back drops it again.
  it('leads with Best again after Back from a Related debates card', () => {
    let requestedDebateId: string | null = null;
    const { result, rerender } = renderHook(() =>
      useClaimDebatePageData({ claimId: CLAIM, spaceId: SPACE, requestedDebateId })
    );
    expect(leftId(result)).toBe(D1);

    requestedDebateId = D2;
    rerender();
    expect(leftId(result)).toBe(D2);

    requestedDebateId = null;
    rerender();
    expect(leftId(result)).toBe(D1);

    // A refetch that reorders Best still holds the restored lead.
    mocks.debateRows = [debate(D3), debate(D1), debate(D2)];
    rerender();
    expect(leftId(result)).toBe(D1);
  });
});
