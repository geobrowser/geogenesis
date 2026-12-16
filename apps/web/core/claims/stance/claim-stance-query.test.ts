import { describe, expect, it } from 'vitest';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { TEMPLATE_ONTOLOGY } from '~/core/templates/ontology';
import type { Entity, Relation } from '~/core/types';

import {
  claimStanceCountsVariables,
  claimStanceEntityFilter,
  claimStanceRelationFilter,
  claimStanceSpaceIds,
  curatedStanceRows,
  decodeClaimStanceCounts,
  decodeClaimStancePage,
  stanceCount,
} from './claim-stance-query';

const CLAIM = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PAGE = '11111111111111111111111111111111';
const VIEWER = '22222222222222222222222222222222';
const OTHER = '33333333333333333333333333333333';

const count = (n: number) => ({ aggregates: { distinctCount: { fromEntityId: n } } });

describe('claim stance scope', () => {
  it('adds the viewer space only when it is a different space', () => {
    expect(claimStanceSpaceIds(PAGE, null)).toEqual([PAGE]);
    expect(claimStanceSpaceIds(PAGE, PAGE)).toEqual([PAGE]);
    expect(claimStanceSpaceIds(PAGE, VIEWER)).toEqual([PAGE, VIEWER]);
  });

  it('scopes the claim entity to the spaces and leaves the relation space open, as the template list does', () => {
    const filter = claimStanceEntityFilter(CLAIM, 'supporting', [PAGE, VIEWER]);
    expect(filter).toEqual({
      typeIds: { overlaps: [CLAIM_TYPE_ID] },
      spaceIds: { overlaps: [PAGE, VIEWER] },
      relations: {
        some: { typeId: { is: TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID }, toEntityId: { is: CLAIM } },
      },
    });
    expect(JSON.stringify(filter.relations)).not.toContain('spaceId');
  });

  it('counts with the same scope the list pages through', () => {
    const filter = claimStanceRelationFilter(CLAIM, 'opposing', [PAGE, VIEWER]);
    expect(filter).toEqual({
      typeId: { is: TEMPLATE_ONTOLOGY.CLAIM_OPPOSES_PROPERTY_ID },
      toEntityId: { is: CLAIM },
      fromEntity: { typeIds: { overlaps: [CLAIM_TYPE_ID] }, spaceIds: { overlaps: [PAGE, VIEWER] } },
    });
    expect(filter).not.toHaveProperty('spaceId');
    expect(claimStanceRelationFilter(CLAIM, 'opposing', [PAGE], ['b'.repeat(32)])).toMatchObject({
      fromEntityId: { in: ['b'.repeat(32)] },
    });
  });
});

describe('decodeClaimStancePage', () => {
  it('votes in the page space when the claim is there, else in the first scoped space that holds it', () => {
    const page = decodeClaimStancePage(
      {
        entitiesConnection: {
          pageInfo: { hasNextPage: true, endCursor: 'c1' },
          nodes: [
            { id: 'x1', name: 'In both', spaceIds: [VIEWER, PAGE] },
            { id: 'x2', name: 'Viewer only', spaceIds: [VIEWER, OTHER] },
            { id: 'x3', name: '  ', spaceIds: [PAGE] },
            null,
          ],
        },
      },
      [PAGE, VIEWER]
    );
    expect(page).toEqual({
      rows: [
        { entityId: 'x1', spaceId: PAGE, name: 'In both' },
        { entityId: 'x2', spaceId: VIEWER, name: 'Viewer only' },
      ],
      hasNextPage: true,
      endCursor: 'c1',
    });
  });

  it('has no next page without a cursor', () => {
    expect(
      decodeClaimStancePage({ entitiesConnection: { pageInfo: { hasNextPage: true, endCursor: null }, nodes: [] } }, [
        PAGE,
      ]).hasNextPage
    ).toBe(false);
  });
});

describe('decodeClaimStanceCounts', () => {
  it('returns the incoming count and how many known ids it holds, 0 where none were asked about', () => {
    expect(
      decodeClaimStanceCounts(
        { supporting: count(140), opposing: count(132), supportingCurated: count(1), opposingCurated: null },
        { supporting: 3, opposing: 0 }
      )
    ).toEqual({ supporting: { incoming: 140, overlap: 1 }, opposing: { incoming: 132, overlap: 0 } });
  });

  it('reads string aggregates and rejects a malformed answer', () => {
    expect(
      decodeClaimStanceCounts(
        {
          supporting: { aggregates: { distinctCount: { fromEntityId: '7' } } },
          opposing: count(0),
        },
        { supporting: 0, opposing: 0 }
      )
    ).toEqual({ supporting: { incoming: 7, overlap: 0 }, opposing: { incoming: 0, overlap: 0 } });
    expect(() =>
      decodeClaimStanceCounts({ supporting: null, opposing: count(0) }, { supporting: 0, opposing: 0 })
    ).toThrow();
  });
});

describe('claimStanceCountsVariables', () => {
  it('asks about every known id (curated rows and session adds) in the overlap, with the incoming filter', () => {
    const variables = claimStanceCountsVariables(CLAIM, [PAGE], { supporting: [OTHER, VIEWER], opposing: [] });
    expect(variables.supportingCurated).toEqual({
      ...claimStanceRelationFilter(CLAIM, 'supporting', [PAGE]),
      fromEntityId: { in: [OTHER, VIEWER] },
    });
    expect(variables.supporting).toEqual(claimStanceRelationFilter(CLAIM, 'supporting', [PAGE]));
    expect(variables.skipSupportingCurated).toBe(false);
    expect(variables.skipOpposingCurated).toBe(true);
  });
});

describe('stanceCount', () => {
  it('adds the known ids the incoming set does not hold yet', () => {
    expect(stanceCount({ incoming: 140, overlap: 1 }, 3)).toBe(142);
    expect(stanceCount({ incoming: 140, overlap: 0 }, 0)).toBe(140);
    // An answer measured against a larger known set (one was dropped since) never goes below incoming.
    expect(stanceCount({ incoming: 140, overlap: 2 }, 1)).toBe(140);
  });
});

describe('curatedStanceRows', () => {
  const relation = (typeId: string, toId: string, name: string | null, toSpaceId?: string): Relation =>
    ({
      id: `${typeId}-${toId}`,
      type: { id: typeId, name: null },
      toEntity: { id: toId, name, value: toId },
      toSpaceId,
      spaceId: PAGE,
      renderableType: 'RELATION',
    }) as unknown as Relation;

  it('lists each side once, in the claim order, skipping unnamed targets and the claim itself', () => {
    const entity = {
      id: CLAIM,
      relations: [
        relation(TEMPLATE_ONTOLOGY.SUPPORTED_BY_PROPERTY_ID, 'c1', 'First', OTHER),
        relation(TEMPLATE_ONTOLOGY.SUPPORTING_ARGUMENTS_PROPERTY_ID, 'c1', 'First again'),
        relation(TEMPLATE_ONTOLOGY.SUPPORTED_BY_PROPERTY_ID, 'c2', null),
        relation(TEMPLATE_ONTOLOGY.SUPPORTED_BY_PROPERTY_ID, CLAIM, 'Itself'),
        relation(TEMPLATE_ONTOLOGY.OPPOSED_BY_PROPERTY_ID, 'c3', 'Against'),
      ],
    } as unknown as Entity;

    expect(curatedStanceRows(entity, 'supporting', PAGE)).toEqual([
      { entityId: 'c1', spaceId: OTHER, name: 'First', curated: true },
    ]);
    expect(curatedStanceRows(entity, 'opposing', PAGE)).toEqual([
      { entityId: 'c3', spaceId: PAGE, name: 'Against', curated: true },
    ]);
  });
});
