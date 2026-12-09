/**
 * Defaults a server component needs to read. `feature-flags.ts` is a client module, so a server
 * import of it gets a reference rather than the value; the definition there reads its default here.
 */

/**
 * `exploreRedesign` (GEO-3963). The Explore document preloads the feed request the page will make,
 * which with the flag on asks for debates only (GEO-3964): the default picks which URL, so flipping
 * it at launch moves the preload with it. A browser that overrides the default gets a preload it
 * does not use, as before.
 */
export const EXPLORE_REDESIGN_ENABLED_BY_DEFAULT = false;
