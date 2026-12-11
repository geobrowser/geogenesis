import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';

/**
 * GEO-3963. The Explore format filter (All formats / Full debates / Clips / Claims / Topics), chosen
 * in the top bar's filter menu (GEO-3966) and carried in the feed's URL state (`exploreFeedSearch`).
 */
export type ExploreFormat = 'all' | 'debates' | 'clips' | 'claims' | 'topics';

export const EXPLORE_FORMATS: readonly ExploreFormat[] = ['all', 'debates', 'clips', 'claims', 'topics'];

export function parseExploreFormat(raw: string | null | undefined): ExploreFormat {
  return raw && (EXPLORE_FORMATS as readonly string[]).includes(raw) ? (raw as ExploreFormat) : 'all';
}

/**
 * The `typeIds` a format sends to `/api/explore/feed`: none for All formats (the route's default
 * types, with claims and topics mixed in between), debates alone for Full debates and Clips (Clips
 * changes how a debate opens, not which debates; decision A7), claims alone for Claims. Topics is not
 * a debate-feed format: it pages the inserts route's topic stream instead.
 */
export function exploreFormatTypeIds(format: ExploreFormat): readonly string[] | undefined {
  switch (format) {
    case 'debates':
    case 'clips':
      return [DEBATE_TYPE_ID];
    case 'claims':
      return [CLAIM_TYPE_ID];
    default:
      return undefined;
  }
}
