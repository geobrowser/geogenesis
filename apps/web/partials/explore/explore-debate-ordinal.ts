/**
 * Stamped on each Explore debate card's root (and on its placeholder) with the debate's 1-based
 * position among the debates the feed draws, for the Save to Geo prompt (GEO-3972). An attribute,
 * not a wrapper element: a wrapper would make every card its wrapper's `:last-child` and take the
 * dividers off the whole feed.
 */
export const DEBATE_ORDINAL_ATTRIBUTE = 'data-explore-debate-ordinal';
