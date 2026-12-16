/**
 * GEO-3966. Explore's single centered column under the `exploreRedesign` flag (prototype `#stream`:
 * `width: min(520px, 100% - 48px)`, 24px between cards; phones `min(520px, 100% - 20px)`, 18px).
 * Everything that lines up with the feed (the welcome card, banners, the cards themselves) reads
 * these rather than writing its own 520.
 */
export const EXPLORE_FEED_COLUMN_PX = 520;
export const EXPLORE_FEED_GAP_PX = 24;
export const EXPLORE_FEED_PHONE_GAP_PX = 18;

/**
 * The column as Tailwind classes. Written out in full (not built from the numbers above) so
 * Tailwind's scanner sees them; a test keeps the two in step.
 */
export const EXPLORE_FEED_COLUMN_CLASS = 'mx-auto w-[min(520px,calc(100%-48px))] md:w-[min(520px,calc(100%-20px))]';
