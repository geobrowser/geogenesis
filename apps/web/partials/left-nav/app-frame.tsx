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
 * The same frame, applied only while `<html>` carries the mark the head script sets from the stored
 * flag (see app-frame-prepaint.ts). The page column uses it on a framed path until React has read the
 * flag, so the first paint already has the frame and nothing moves when hydration swaps in
 * `APP_FRAME_COLUMN_CLASS`. Keep the two in step: Tailwind only generates classes it finds written
 * out whole, so this one can't be derived from the other.
 */
export const APP_FRAME_COLUMN_PENDING_CLASS =
  '[html[data-explore-redesign]_&]:mt-4 [html[data-explore-redesign]_&]:mr-4 [html[data-explore-redesign]_&]:bg-white [html[data-explore-redesign]_&]:[--app-frame-top:16px] mobile:[html[data-explore-redesign]_&]:mx-1 mobile:[html[data-explore-redesign]_&]:mt-1 mobile:[html[data-explore-redesign]_&]:[--app-frame-top:4px]';

/**
 * Before hydration the app renders the old 200px browse sidebar, and the left nav (220px open) only
 * replaces it once the flag is read, so every page's column moved 20px right. While the head script's
 * mark is on `<html>`, the nav's slot takes the open nav's width and gray and hides the old sidebar.
 * The open width because the stored collapsed state is not read before hydration either.
 */
export const LEFT_NAV_SLOT_PENDING_CLASS =
  '[html[data-explore-redesign]_&]:w-[220px] [html[data-explore-redesign]_&]:shrink-0 [html[data-explore-redesign]_&]:bg-[#f9f9f9] [html[data-explore-redesign]_&>*]:hidden';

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
 * Explore under the redesign draws its own head, so the shell renders no navbar and no 2ch gutter
 * there (`pageOwnsHead` in entry.tsx). The flag is only read after hydration, so the server HTML
 * still had the 44px navbar, and the whole column jumped up 44px when it went (CLS 0.05 on a phone).
 * Before hydration, while the head script's mark is on `<html>` (see app-frame-prepaint.ts), the page
 * column takes the first class to hide its navbar and the page's wrapper takes the second to drop the
 * gutter, so the first paint already matches. Without the mark (flag off) they do nothing.
 */
export const PAGE_OWNS_HEAD_NAVBAR_PENDING_CLASS = '[html[data-explore-redesign]_&_[data-app-navbar]]:hidden';
export const APP_SHELL_GUTTER_PENDING_CLASS = '2xl:[html[data-explore-redesign]_&]:px-0';

/**
 * A stored `exploreRedesign` that differs from the default (testers): the server drew the other
 * version, nav and page, which hydration swaps out. Until then the nav slot and the page column are
 * hidden, so the wrong one never shows. The head script sets the mark (app-frame-prepaint.ts).
 */
export const EXPLORE_REDESIGN_SWAP_PENDING_CLASS = '[html[data-explore-redesign-swap]_&]:invisible';

/**
 * The redesigned claim page's frame, from its own `section[data-claim-page]` rather than the atom it
 * sets after hydration, so its server HTML is framed. Keep in step with `APP_FRAME_COLUMN_CLASS`.
 */
export const CLAIM_PAGE_FRAME_COLUMN_CLASS =
  '[&:has([data-claim-page])]:mt-4 [&:has([data-claim-page])]:mr-4 [&:has([data-claim-page])]:bg-white [&:has([data-claim-page])]:[--app-frame-top:16px] mobile:[&:has([data-claim-page])]:mx-1 mobile:[&:has([data-claim-page])]:mt-1 mobile:[&:has([data-claim-page])]:[--app-frame-top:4px]';

/**
 * The redesigned claim page (GEO-3974) owns its head and sits in the same white panel, but the server
 * can't tell it from today's claim page, so its HTML is today's page under the navbar, and at hydration
 * the column moved into the panel (CLS 0.047 on a phone). Until then the route marks its server HTML
 * (`data-claim-page-pending`, entity-page-body.tsx); while that marker and the head script's mark are
 * both there, the column hides its navbar and today's page, drops the shell's gutter and `<Main>`'s
 * centring and padding (as `isFullWidth` does), and takes the frame, as the redesigned page will. Keep
 * the frame in step with `APP_FRAME_COLUMN_CLASS`.
 */
export const CLAIM_PAGE_PENDING_COLUMN_CLASS =
  '[html[data-explore-redesign]_&:has([data-claim-page-pending])_[data-app-navbar]]:hidden [html[data-explore-redesign]_&:has([data-claim-page-pending])_main>*]:invisible [html[data-explore-redesign]_&:has([data-claim-page-pending])_:has(>main)]:px-0 [html[data-explore-redesign]_&:has([data-claim-page-pending])_main]:mx-0 [html[data-explore-redesign]_&:has([data-claim-page-pending])_main]:max-w-none [html[data-explore-redesign]_&:has([data-claim-page-pending])_main]:py-0 [html[data-explore-redesign]_&:has([data-claim-page-pending])]:mt-4 [html[data-explore-redesign]_&:has([data-claim-page-pending])]:mr-4 [html[data-explore-redesign]_&:has([data-claim-page-pending])]:bg-white [html[data-explore-redesign]_&:has([data-claim-page-pending])]:[--app-frame-top:16px] mobile:[html[data-explore-redesign]_&:has([data-claim-page-pending])]:mx-1 mobile:[html[data-explore-redesign]_&:has([data-claim-page-pending])]:mt-1 mobile:[html[data-explore-redesign]_&:has([data-claim-page-pending])]:[--app-frame-top:4px]';

/**
 * The prototype scrolls the feed inside its fixed panel. Here the window keeps scrolling (scroll
 * restoration on Back, the feed's window-scroll observers and the sticky head all rely on it), so the
 * panel's edge is a fixed overlay instead: a transparent rounded box whose spread shadow paints the
 * gutters and the corners outside it gray. Content scrolls under the gutter as it would under the
 * prototype's panel edge. It never takes pointer events; it sits above the page's sticky head
 * (z-60) so the head's square corners stay inside the rounded ones, and below menus and dialogs
 * (z-100 and up). `pending` draws it before hydration from the head script's mark on `<html>` (see
 * `APP_FRAME_COLUMN_PENDING_CLASS`).
 */
export function AppFrameMat({
  navWidth,
  pending = false,
}: {
  navWidth: number;
  /** `'claim-page'`: also only while the claim route's marker is there (`CLAIM_PAGE_PENDING_COLUMN_CLASS`). */
  pending?: boolean | 'claim-page';
}) {
  return (
    <div
      aria-hidden
      data-app-frame
      className={cx(
        'pointer-events-none fixed inset-y-0 right-0 z-[62] overflow-hidden transition-[left] duration-300 ease-[cubic-bezier(.28,.75,.15,1)] motion-reduce:transition-none mobile:left-0!',
        // Before the flag is read: shown only under the head script's mark, like the column's frame.
        pending === true && 'hidden [html[data-explore-redesign]_&]:block',
        pending === 'claim-page' &&
          'hidden [html:has([data-claim-page])_&]:block [html[data-explore-redesign]:has([data-claim-page-pending])_&]:block'
      )}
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
