import { describe, expect, it } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import type { ExploreFeedRow } from '~/core/explore/explore-card-item';

import { type ClaimPageLeft, arrivalStartAt, pickClaimPageDebate } from './use-claim-debate-page-data';

const CLAIM = 'cccccccccccccccccccccccccccccccc';

function debate(id: string, claimId: string | null = CLAIM): ExploreFeedRow {
  return {
    entityId: id,
    spaceId: '11111111111111111111111111111111',
    types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }],
    createdAtSec: 0,
    title: id,
    description: null,
    imageUrl: null,
    recordingUrls: [],
    debateVideoUrls: [],
    debateClaim: claimId ? { entityId: claimId, name: 'Claim' } : null,
    commentCount: 0,
    isMemberOrEditor: false,
  };
}

const best = debate('d1');
const second = debate('d2');
const rows = [best, second];

describe('pickClaimPageDebate', () => {
  it('leads with the best-ranked debate when none is named', () => {
    expect(
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: null,
        debateRows: rows,
        debatesSettled: true,
        requestedRow: undefined,
      })
    ).toEqual({ status: 'debate', row: best });
  });

  it('takes a named debate from the first page without waiting for a lookup', () => {
    expect(
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: 'D2',
        debateRows: rows,
        debatesSettled: false,
        requestedRow: undefined,
      })
    ).toEqual({ status: 'debate', row: second });
  });

  it('waits for the lookup of a named debate that is not on the first page', () => {
    expect(
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: 'd9',
        debateRows: rows,
        debatesSettled: true,
        requestedRow: undefined,
      })
    ).toEqual({ status: 'pending' });
  });

  it('takes a named debate past row 20 or from another space when it argued this claim', () => {
    const far = debate('d9');
    expect(
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: 'd9',
        debateRows: rows,
        debatesSettled: true,
        requestedRow: far,
      })
    ).toEqual({ status: 'debate', row: far });
  });

  it('falls back to the best-ranked debate for a junk id or a debate of another claim', () => {
    for (const requestedRow of [null, debate('d9', 'dddddddddddddddddddddddddddddddd'), debate('d9', null)]) {
      expect(
        pickClaimPageDebate({ claimId: CLAIM, requestedId: 'd9', debateRows: rows, debatesSettled: true, requestedRow })
      ).toEqual({ status: 'debate', row: best });
    }
  });

  it('keeps the debate already on the left while it is still listed, else the new best', () => {
    const reordered = [second, best];
    const pick = (heldId: string, debateRows: ExploreFeedRow[]) =>
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: null,
        debateRows,
        debatesSettled: true,
        requestedRow: undefined,
        heldId,
      });
    expect(pick('D1', reordered)).toEqual({ status: 'debate', row: best });
    expect(pick('d7', reordered)).toEqual({ status: 'debate', row: second });
    // A named debate still wins over the held one.
    expect(
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: 'd2',
        debateRows: rows,
        debatesSettled: true,
        requestedRow: undefined,
        heldId: 'd1',
      })
    ).toEqual({ status: 'debate', row: second });
  });

  it('has no debate when the claim has none', () => {
    expect(
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: 'd9',
        debateRows: [],
        debatesSettled: true,
        requestedRow: null,
      })
    ).toEqual({ status: 'none' });
    expect(
      pickClaimPageDebate({
        claimId: CLAIM,
        requestedId: null,
        debateRows: [],
        debatesSettled: false,
        requestedRow: undefined,
      })
    ).toEqual({ status: 'pending' });
  });
});

describe('arrivalStartAt', () => {
  const left = (id: string, kind: ClaimPageLeft['kind'] = 'debate') =>
    ({ kind, item: { entityId: id } }) as unknown as ClaimPageLeft;

  it('seeks the requested debate', () => {
    expect(arrivalStartAt(left('d2'), 'D2', 300)).toBe(300);
  });

  it("does not seek a fallback debate to another recording's second", () => {
    expect(arrivalStartAt(left('d1'), 'junk', 300)).toBeNull();
    expect(arrivalStartAt(left('d1'), null, 300)).toBeNull();
  });

  it('does not seek the claim card or without t', () => {
    expect(arrivalStartAt(left('d2', 'claim'), 'd2', 300)).toBeNull();
    expect(arrivalStartAt(left('d2'), 'd2', null)).toBeNull();
    expect(arrivalStartAt(null, 'd2', 300)).toBeNull();
  });
});
