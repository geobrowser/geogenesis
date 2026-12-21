import type * as React from 'react';

/**
 * The size of the Explore redesign's debate card (GEO-3967), shared by the card and by the
 * placeholder that holds its place until it comes near the viewport, so the two cannot drift apart
 * and the feed does not move when one becomes the other.
 *
 * The media is the prototype's `.media-space`, 970 wide by 1044 tall, the two speakers split at a 50%
 * seam.
 *
 * Desktop: the card's full width (480 in the 520 column), as the prototype's at every window height,
 * except in a band of heights where a little less video keeps the vote row of a resting card in the
 * window. A pressed card rests under the head (`--app-head-height`, the frame's 16px gutter on
 * desktop) and its chrome is 184px (40 of shell padding, 20 above the claim, its two 25px lines, 24,
 * the 50px row), so it fits when the media is
 *
 *   `(100svh − head − 184px) × 970/1044` wide
 *
 * That is applied only from 653px of window height, where it is at least 420px; below that, fitting
 * would take the video under 420, so the card keeps the prototype's 480 and the window scrolls to the
 * vote row, as the prototype's does. From 717px up it is the full 480 (at 1280×720 the row ends at
 * about 717).
 *
 * `--app-tab-bar-height` is the debates app's phone tab bar, 0px everywhere else.
 *
 * Phones (`md:` and below): held so the whole card fits the window it is watched in:
 *
 *   `(100svh − head allowance − chrome) × 970/1044`
 *
 * The head allowance is the sticky head (`--app-head-height`, GEO-3963; 44px where no shell sets it)
 * plus the 32px feed gap. The chrome is 32 (the shell's 16px padding top and bottom) + 16 (one card
 * padding above the claim) + 46 (two 23px claim lines) + 20 (above the vote row) + 44 (the vote row)
 * + 2 to spare = 160px. Never under 240px, and never wider than the card.
 *
 * The results band that slides open after a vote is not reserved anywhere: it grows the card
 * downward from the vote row, so the card's top and everything above it stay where they were.
 */
export const EXPLORE_DEBATE_MEDIA_WIDTH =
  'clamp(240px, calc((100svh - var(--app-head-height,44px) - var(--app-tab-bar-height,0px) - 32px - 160px) * 970 / 1044), 100%)';

/** See {@link EXPLORE_DEBATE_MEDIA_WIDTH}: desktop, from 653px of window height. */
export const EXPLORE_DEBATE_DESKTOP_FIT_WIDTH =
  'clamp(420px, calc((100svh - var(--app-head-height,44px) - var(--app-tab-bar-height,0px) - 184px) * 970 / 1044), 100%)';

/**
 * The media's width classes. The desktop band is its own media query (768px and wider, 653px and
 * taller) so it never overlaps `md:`, and the two never depend on stylesheet order. They read the
 * variables {@link EXPLORE_DEBATE_CARD_STYLE} sets on the card.
 */
export const EXPLORE_DEBATE_MEDIA_WIDTH_CLASS =
  'w-full [@media(min-width:768px)_and_(min-height:653px)]:w-[var(--explore-desktop-media-width)] md:w-[var(--explore-media-width)]';

/** The media frame's box: centered, the prototype's aspect, at the width above. */
export const EXPLORE_DEBATE_MEDIA_BOX_CLASS = `mx-auto aspect-[970/1044] max-w-full ${EXPLORE_DEBATE_MEDIA_WIDTH_CLASS}`;

/** Set on the card's root (or its placeholder's) for {@link EXPLORE_DEBATE_MEDIA_WIDTH_CLASS}. */
export const EXPLORE_DEBATE_CARD_STYLE = {
  '--explore-media-width': EXPLORE_DEBATE_MEDIA_WIDTH,
  '--explore-desktop-media-width': EXPLORE_DEBATE_DESKTOP_FIT_WIDTH,
} as React.CSSProperties;

/**
 * Under the media the placeholder lays out the debate's own claim in the card's claim type (the same
 * classes, invisible), so it is as many lines tall as the real card's heading, then this: the gap above
 * the vote row and the row, 24 + 50 on desktop and 20 + 44 on phones. With the shell's padding and a
 * two-line claim that is the 184 and 158 of chrome measured on the real card (a resting card is
 * 517 + 184 = 701px at 1440×900, 355 + 158 = 513px on a 390×844 phone). A claim of one or three lines
 * moves the row by one line in both.
 */
export const EXPLORE_DEBATE_BELOW_CLAIM_CLASS = 'mt-6 h-[50px] md:mt-5 md:h-[44px]';
