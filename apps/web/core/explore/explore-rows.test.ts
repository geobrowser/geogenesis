import { describe, expect, it } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';

import type { ExploreFeedItem } from './explore-card-item';
import { composeExploreRows, exploreDebateOrder } from './explore-rows';

const CLAIM_TYPE = { id: 'claim-type', name: 'Claim' };
const DEBATE_TYPE = { id: DEBATE_TYPE_ID, name: 'Debate' };

function item(entityId: string, type: { id: string; name: string }): ExploreFeedItem {
  return { entityId, spaceId: `space-${entityId}`, types: [type] } as unknown as ExploreFeedItem;
}

describe('exploreDebateOrder', () => {
  it('is the debates among the rows, in the order the reader sees them', () => {
    const feed = [item('d1', DEBATE_TYPE), item('c1', CLAIM_TYPE), item('d2', DEBATE_TYPE), item('d3', DEBATE_TYPE)];
    const { rows } = composeExploreRows({ feed });
    expect(rows.map(row => row.item.entityId)).toEqual(['d1', 'c1', 'd2', 'd3']);
    expect(exploreDebateOrder(rows).map(debate => debate.entityId)).toEqual(['d1', 'd2', 'd3']);
  });
});
