/**
 * GEO-3963. The Explore format filter (All formats / Full debates / Clips / Claims / Topics). The
 * menu and its context arrive with the top bar (GEO-3966); the type lives here so the feed's URL state
 * (`exploreFeedSearch`) can carry it from the start.
 */
export type ExploreFormat = 'all' | 'debates' | 'clips' | 'claims' | 'topics';

export const EXPLORE_FORMATS: readonly ExploreFormat[] = ['all', 'debates', 'clips', 'claims', 'topics'];

export function parseExploreFormat(raw: string | null | undefined): ExploreFormat {
  return raw && (EXPLORE_FORMATS as readonly string[]).includes(raw) ? (raw as ExploreFormat) : 'all';
}
