'use client';

import cx from 'classnames';

/**
 * GEO-3965. Under `exploreRedesign` the prototype draws Explore in a white panel on the nav's gray
 * (guest.css `main`): a 16px gutter above and to the right (4px all round on phones), a 1px #ECECEC
 * border and 20px top corners (17px on phones). Only Explore has it; other pages keep the full-bleed
 * column next to the nav.
 */
export function isFramedPath(pathname: string | null | undefined) {
  return pathname === '/explore';
}

/**
 * Classes for the page column on a framed page: it starts below the top gutter and stops short of the
 * right one, and publishes the top gutter as `--app-frame-top` so the column's sticky head can stop
 * there instead of at 0.
 */
export const APP_FRAME_COLUMN_CLASS =
  'mt-4 mr-4 bg-white [--app-frame-top:16px] mobile:mx-1 mobile:mt-1 mobile:[--app-frame-top:4px]';

/**
 * The 2ch side gutter the app shell gives every page under 1536px. A page that draws its own head
 * (Explore under `exploreRedesign`) lays its head and column out against the frame's edges instead:
 * the prototype's `main` has no padding, its column is `100% - 48px` (`100% - 20px` on phones). With
 * the gutter kept, everything on Explore sat 2ch in on each side, so a phone card was 328px wide
 * where the prototype's is 362px.
 */
export function appShellGutterClass({
  graphExplorerActive,
  pageOwnsHead,
}: {
  graphExplorerActive: boolean;
  pageOwnsHead: boolean;
}) {
  return graphExplorerActive || pageOwnsHead ? undefined : '2xl:px-[2ch]';
}

/**
 * The prototype scrolls the feed inside its fixed panel. Here the window keeps scrolling (scroll
 * restoration on Back, the feed's window-scroll observers and the sticky head all rely on it), so the
 * panel's edge is a fixed overlay instead: a transparent rounded box whose spread shadow paints the
 * gutters and the corners outside it gray. Content scrolls under the gutter as it would under the
 * prototype's panel edge. It never takes pointer events; it sits above the page's sticky head
 * (z-60) so the head's square corners stay inside the rounded ones, and below menus and dialogs
 * (z-100 and up).
 */
export function AppFrameMat({ navWidth }: { navWidth: number }) {
  return (
    <div
      aria-hidden
      data-app-frame
      className="pointer-events-none fixed inset-y-0 right-0 z-[62] overflow-hidden transition-[left] duration-300 ease-[cubic-bezier(.28,.75,.15,1)] motion-reduce:transition-none mobile:left-0!"
      style={{ left: navWidth }}
    >
      <div
        className={cx(
          'absolute top-4 right-4 bottom-0 left-0 rounded-t-[20px] border border-b-0 border-[#ececec] shadow-[0_0_0_100vmax_#f9f9f9]',
          'mobile:top-1 mobile:right-1 mobile:left-1 mobile:rounded-t-[17px]'
        )}
      />
    </div>
  );
}
