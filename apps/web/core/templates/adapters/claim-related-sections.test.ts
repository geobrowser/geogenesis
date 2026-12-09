import { describe, expect, it } from 'vitest';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { ID } from '~/core/id';
import type { Relation } from '~/core/types';

import { MORE_CLAIMS_LIMIT, claimTopicPill, claimTopicRelations, moreClaimsInTopic } from './claim-related-sections';

const SPACE = '11111111111111111111111111111111';
const TOPIC_SPACE = '22222222222222222222222222222222';
const T1 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const T2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const OTHER_PROPERTY = 'cccccccccccccccccccccccccccccccc';

function relation(toId: string, overrides: Partial<Relation> = {}): Relation {
  return {
    id: `rel-${toId}-${Math.random()}`,
    entityId: 'e',
    spaceId: SPACE,
    type: { id: TOPICS_PROPERTY_ID, name: 'Topics' },
    fromEntity: { id: 'claim', name: 'Claim' },
    toEntity: { id: toId, name: `Topic ${toId.slice(0, 2)}`, value: toId },
    renderableType: 'RELATION',
    ...overrides,
  } as Relation;
}

describe('claimTopicRelations', () => {
  it('keeps one live Topics relation per topic, in the claim’s order', () => {
    const relations = [
      relation(T2),
      relation(OTHER_PROPERTY, { type: { id: OTHER_PROPERTY, name: 'Other' } }),
      // The same topic again, written as a dashed UUID.
      relation(ID.hexToUuid(T2)),
      relation(T1, { isDeleted: true }),
      relation(T1),
    ];
    expect(claimTopicRelations(relations).map(r => r.toEntity.id)).toEqual([T2, T1]);
  });

  it('reads no relations as no topics', () => {
    expect(claimTopicRelations(undefined)).toEqual([]);
  });
});

describe('claimTopicPill', () => {
  it("links to the topic in its own space, with the batch's image", () => {
    const pill = claimTopicPill(relation(T1, { toSpaceId: TOPIC_SPACE }), SPACE, new Map([[T1, 'ipfs://img']]));
    expect(pill).toEqual({ id: T1, label: 'Topic aa', imageUrl: 'ipfs://img', href: `/space/${TOPIC_SPACE}/${T1}` });
  });

  it("falls back to the page's space and no image", () => {
    const pill = claimTopicPill(relation(T1), SPACE, undefined);
    expect(pill.href).toBe(`/space/${SPACE}/${T1}`);
    expect(pill.imageUrl).toBeNull();
  });
});

describe('moreClaimsInTopic', () => {
  const row = (n: number) => ({
    entityId: String(n).repeat(32).slice(0, 32),
    title: `Claim ${n}`,
    description: n === 1 ? 'Why it matters' : null,
    spaceId: n === 2 ? TOPIC_SPACE : '',
  });

  it('drops claims already shown and caps the list', () => {
    const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(row);
    // A shown id may come as a dashed UUID.
    const items = moreClaimsInTopic(rows, [ID.hexToUuid(row(3).entityId)], SPACE);
    expect(items).toHaveLength(MORE_CLAIMS_LIMIT);
    expect(items.map(item => item.title)).toEqual(['Claim 1', 'Claim 2', 'Claim 4', 'Claim 5', 'Claim 6', 'Claim 7']);
  });

  it('maps a row to a claim link in its own space, its description as the meta line', () => {
    const [first, second] = moreClaimsInTopic([row(1), row(2)], [], SPACE);
    expect(first).toMatchObject({ kind: 'claim', title: 'Claim 1', meta: 'Why it matters' });
    expect(first.href).toBe(`/space/${SPACE}/${row(1).entityId}`);
    expect(second.href).toBe(`/space/${TOPIC_SPACE}/${row(2).entityId}`);
    expect(second.meta).toBeUndefined();
  });
});
