import { describe, expect, it } from 'vitest';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import type { ExploreFeedRow } from '~/core/explore/explore-card-item';

import {
  RELATED_DEBATES_LIMIT,
  relatedDebateRows,
  toRelatedDebateModel,
  topicDebatesFilters,
} from './use-related-debates';

function row(id: string, title = `Claim | Alice vs. Bob ${id}`, claimId: string | null = 'claim-a'): ExploreFeedRow {
  return {
    entityId: id,
    spaceId: 'space-1',
    types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }],
    createdAtSec: 1_700_000_000,
    title,
    description: null,
    imageUrl: null,
    debateClaim: claimId ? { entityId: claimId, name: 'Claim' } : null,
  } as unknown as ExploreFeedRow;
}

const ids = (rows: readonly ExploreFeedRow[]) => rows.map(r => r.entityId);

describe('relatedDebateRows', () => {
  it("lists the claim's other debates first, then the topics' debates, without the lead", () => {
    const rows = relatedDebateRows({
      sameClaimRows: [row('lead'), row('s1'), row('s2')],
      topicRows: [row('t1', undefined, 'claim-b'), row('t2', undefined, 'claim-c')],
      leadDebateId: 'lead',
    });
    expect(ids(rows)).toEqual(['s1', 's2', 't1', 't2']);
  });

  it('lists a debate once, in its first place, matching ids in either form', () => {
    const rows = relatedDebateRows({
      sameClaimRows: [row('aaaabbbbccccddddeeeeffff00001111')],
      topicRows: [row('aaaabbbb-cccc-dddd-eeee-ffff00001111'), row('t1')],
      leadDebateId: null,
    });
    expect(ids(rows)).toEqual(['aaaabbbbccccddddeeeeffff00001111', 't1']);
  });

  it('leaves out debates featuring a debater Geo does not feature, from either list', () => {
    const rows = relatedDebateRows({
      sameClaimRows: [row('s1', 'Claim | CptMoh vs. Bob'), row('s2')],
      topicRows: [row('t1', 'Other | Alice vs. Yaniv Tal'), row('t2')],
      leadDebateId: null,
    });
    expect(ids(rows)).toEqual(['s2', 't2']);
  });

  it('stops at the carousel limit', () => {
    const many = Array.from({ length: 20 }, (_, i) => row(`t${i}`));
    const rows = relatedDebateRows({ sameClaimRows: [row('s1')], topicRows: many, leadDebateId: null });
    expect(rows).toHaveLength(RELATED_DEBATES_LIMIT);
    expect(rows[0].entityId).toBe('s1');
  });

  it('is empty when there is nothing else', () => {
    expect(relatedDebateRows({ sameClaimRows: [row('lead')], topicRows: [], leadDebateId: 'lead' })).toEqual([]);
  });
});

describe('topicDebatesFilters', () => {
  it("asks for the space's debates carrying any of the topics, in one relation test", () => {
    const { debates, debateRelations } = topicDebatesFilters('space-1', ['topic-1', 'topic-2']);
    const relation = {
      typeId: { is: TOPICS_PROPERTY_ID },
      spaceId: { is: 'space-1' },
      toEntityId: { in: ['topic-1', 'topic-2'] },
    };
    expect(debates).toEqual({
      typeIds: { overlaps: [DEBATE_TYPE_ID] },
      spaceIds: { overlaps: ['space-1'] },
      relations: { some: relation },
    });
    expect(debateRelations).toEqual(relation);
  });
});

describe('toRelatedDebateModel', () => {
  it("opens the debate on its claim's page, leading with it", () => {
    const model = toRelatedDebateModel(row('d1', 'Claim | Alice vs. Bob', 'claim-b'), undefined);
    expect(model.href).toBe('/space/space-1/claim-b?debate=d1');
    expect(model.spaceId).toBe('space-1');
    expect(model.claimTitle).toBe('Claim');
    expect(model.participants.map(p => p.name)).toEqual(['Alice', 'Bob']);
  });

  it('opens a debate with no claim on its own page, as the Topic card does', () => {
    const model = toRelatedDebateModel(row('d1', 'Claim | Alice vs. Bob', null), undefined);
    expect(model.href).toBe('/space/space-1/d1');
    expect(model.spaceId).toBe('space-1');
  });
});
