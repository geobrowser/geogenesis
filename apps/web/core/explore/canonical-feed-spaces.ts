import { type BrowseSpaceRow, fetchSpaceRows } from '~/core/browse/fetch-browse-sidebar-data';
import { ROOT_SPACE } from '~/core/constants';
import { normId } from '~/core/utils/norm-id';
import { RANKED_SPACE_IDS } from '~/core/utils/space/space-ranking';

/**
 * GEO-3953 stop gap. The feed's space scope when the Featured walk succeeds but finds no spaces.
 *
 * A signed-out reader's Explore scope is the Featured list, so an edit that untags every Featured
 * topic in Root empties the feed. The canonical spaces stand in until Root is re-curated. Root is
 * left out, as the walk never features it.
 */
const CANONICAL_FEED_SPACE_IDS = RANKED_SPACE_IDS.filter(id => id !== ROOT_SPACE);

const ROWS_TTL_MS = 5 * 60 * 1000;

let cached: { at: number; rows: Promise<BrowseSpaceRow[]> } | null = null;

/** Exported for tests. */
export function clearCanonicalFeedSpacesCache(): void {
  cached = null;
}

/** Rows for the canonical spaces, names and images included, shared across requests for 5 minutes. */
export function canonicalFeedSpaceRows(): Promise<BrowseSpaceRow[]> {
  if (cached && Date.now() - cached.at < ROWS_TTL_MS) return cached.rows;

  const rows = fetchSpaceRows([...CANONICAL_FEED_SPACE_IDS]).then(map => {
    const byId = new Map([...map.values()].map(row => [normId(row.id), row]));
    return CANONICAL_FEED_SPACE_IDS.map(id => byId.get(id) ?? { id, name: id.slice(0, 8), image: null, unnamed: true });
  });
  const entry = { at: Date.now(), rows };
  cached = entry;
  // A failed names lookup still scopes the feed, but is not kept: the next request tries again.
  rows.then(
    list => {
      if (cached === entry && list.some(row => row.unnamed)) cached = null;
    },
    () => {
      if (cached === entry) cached = null;
    }
  );
  return rows;
}
