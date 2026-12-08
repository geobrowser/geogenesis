import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { normId } from '~/core/utils/norm-id';

import type { ExploreFeedItem } from './explore-card-item';

/**
 * GEO-3963 (A/C contract item 1). The rows Explore renders, and the debates among them in the order
 * the reader sees them, which is what full screen steps through (GEO-3973).
 *
 * This is the stand-in the contract asks for while the feed mix (GEO-3964, #3288) is not on this
 * branch: the same names and row shape, with no text cards placed yet, so every row is one of the
 * feed's own items. The mix replaces `composeExploreRows` with its ledger-based composer; the row
 * shape and `exploreDebateOrder` stay as they are, so callers do not change.
 */

export type ExploreTextKind = 'claim' | 'topic';

export type ExploreRow =
  | {
      kind: 'item';
      item: ExploreFeedItem;
      /** Index in the debate feed's own list. */
      index: number;
      /** Decided in a batch that placed at least one text card. Always false here: no mix yet. */
      mixed: boolean;
    }
  | { kind: 'text'; item: ExploreFeedItem; textKind: ExploreTextKind; afterIndex: number };

export function isExploreDebate(item: { types: readonly { id: string }[] }): boolean {
  return item.types.some(type => normId(type.id) === normId(DEBATE_TYPE_ID));
}

export type ComposeExploreRowsInput = {
  /** The feed's own items, in its own order (seen-hiding, the entry card and the lead already applied). */
  feed: readonly ExploreFeedItem[];
};

export type ComposeExploreRowsResult = {
  rows: ExploreRow[];
};

/** The feed's items as rows, in order. Pure. */
export function composeExploreRows({ feed }: ComposeExploreRowsInput): ComposeExploreRowsResult {
  return { rows: feed.map((item, index) => ({ kind: 'item', item, index, mixed: false })) };
}

/** The debates in the order the reader sees them: what full screen steps through (contract item 1). */
export function exploreDebateOrder(rows: readonly ExploreRow[]): ExploreFeedItem[] {
  return rows.flatMap(row => (row.kind === 'item' && isExploreDebate(row.item) ? [row.item] : []));
}
