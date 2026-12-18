// For share cards whose content the route controls: a good card for a day, the default card
// (shown when an image or GeoDB failed) briefly, so a recovered image appears soon.
export const OG_CARD_CACHE = 'public, s-maxage=86400, stale-while-revalidate=3600';
export const OG_FALLBACK_CACHE = 'public, s-maxage=300';
