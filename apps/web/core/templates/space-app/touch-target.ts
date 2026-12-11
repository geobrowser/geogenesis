/**
 * Widens a small control's hit area to 40px on touch screens without changing how it looks.
 * The element must be positioned (`relative`, `absolute`, ...).
 */
export const TOUCH_HIT_AREA =
  "no-hover:after:absolute no-hover:after:top-1/2 no-hover:after:left-1/2 no-hover:after:h-10 no-hover:after:w-[max(100%,2.5rem)] no-hover:after:-translate-x-1/2 no-hover:after:-translate-y-1/2 no-hover:after:content-['']";

/** Room inside a horizontal scroller (which clips vertically) for its controls' hit areas. */
export const TOUCH_SCROLL_ROOM = 'no-hover:-my-1.5 no-hover:py-1.5';
