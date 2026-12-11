import { APP_NAVBAR_HEIGHT } from '~/partials/entity-page/entity-sticky-header-host';

/** The variable a feed's scope sets to how much of the top of the window covers it. */
export const FEED_HEAD_HEIGHT_VAR = '--app-head-height';

/** `--app-head-height` where `element` sits, as CSS; the navbar's height where nothing sets it. */
export function feedHeadHeightCss(element: Element | null | undefined): string {
  const value = element ? getComputedStyle(element).getPropertyValue(FEED_HEAD_HEIGHT_VAR).trim() : '';
  return value || `${APP_NAVBAR_HEIGHT}px`;
}

const resolved = new Map<string, number>();

/** {@link feedHeadHeightCss} in px. A `calc()` is measured once per value and root font size. */
export function feedHeadHeightPx(element: Element | null | undefined): number {
  const css = feedHeadHeightCss(element);
  const px = /^(-?\d+(?:\.\d+)?)px$/.exec(css);
  if (px) return Number(px[1]);
  const key = `${css}|${getComputedStyle(document.documentElement).fontSize}`;
  let height = resolved.get(key);
  if (height === undefined) {
    const probe = document.createElement('div');
    probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;width:0;height:${css}`;
    document.body.appendChild(probe);
    height = probe.getBoundingClientRect().height;
    probe.remove();
    resolved.set(key, height);
  }
  return height;
}
