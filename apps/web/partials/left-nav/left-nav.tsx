'use client';

import * as React from 'react';

import cx from 'classnames';
import { useAtom } from 'jotai';
import { usePathname } from 'next/navigation';

import { useBountiesEnabled } from '~/core/bounties/config';
import { type BrowseSpaceRow, browseSidebarVisibleSpaces } from '~/core/browse/fetch-browse-sidebar-data';
import { DOCUMENTATION_SPACE_ENTITY_ID, DOCUMENTATION_SPACE_ID } from '~/core/constants';
import { useDebatesHub } from '~/core/debates/matchmaking/use-debates-hub';
import { useLastSettled } from '~/core/hooks/use-last-settled';
import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';
import { NavUtils } from '~/core/utils/utils';
import { useGeoConnectLogin } from '~/core/wallet';
import { useAccountAddress } from '~/core/wallet/account-readiness';

import { Menu } from '~/design-system/menu';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';

import { PersonalSpaceNavLink, SpaceRowLink } from '~/partials/browse-sidebar/browse-sidebar';
import { useBrowseSidebarBackground } from '~/partials/browse-sidebar/use-browse-sidebar-background';
import { MobileNavbarBrand } from '~/partials/navbar/mobile-navbar-brand';

import { isFramedPath } from './app-frame';
import { LEFT_NAV_ICON, leftNavMoreLinks } from './left-nav-links';
import { LEFT_NAV_RAIL_WIDTH_PX, LEFT_NAV_WIDTH_PX } from './left-nav-widths';

export { LEFT_NAV_RAIL_WIDTH_PX, LEFT_NAV_WIDTH_PX };

/** The bottom bar's height, published by `AccountCluster` so the scroll area can clear it. */
export const ACCOUNT_CLUSTER_HEIGHT_VAR = '--account-cluster-height';
/** Its width, which the phone head's breadcrumb stops short of. */
export const ACCOUNT_CLUSTER_WIDTH_VAR = '--account-cluster-width';

// guest.css `.nlink`: 36px tall, 12px in (13px on the rail), 13px gap, 8px radius, #444 at weight 500.
// The type is the app's Calibre, not the prototype's Geist. Calibre sets smaller, so it runs at 18px:
// that matches Geist 15px in x-height (8px) and label width; 16px (`text-browseMenu`) reads ~11% small.
const itemBase =
  'group/nav-item flex h-9 min-h-9 w-full shrink-0 items-center gap-[13px] overflow-hidden rounded-[8px] text-left text-[18px] leading-none font-medium tracking-[-0.35px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text';
const itemIdle = 'text-[#444] hover:bg-[#efefef]';
const itemActive = 'bg-[#efefef] text-text';
// The old More destinations, as a quieter footer under the spaces: smaller, gray, plain links (the
// design system's `MenuItem` has no way to open in a new tab).
const moreItemClass =
  'flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-breadcrumb text-grey-04 hover:bg-grey-01 hover:text-text focus-visible:bg-grey-01 focus-visible:text-text focus-visible:outline-none mobile:min-h-11';

type Presentation = 'desktop' | 'mobile';

function NavIcon({ src }: { src: string }) {
  return (
    <img src={src} alt="" width={22} height={22} className="h-[22px] w-[22px] max-w-none shrink-0" draggable={false} />
  );
}

function ItemLabel({ children, rail }: { children: React.ReactNode; rail: boolean }) {
  // The label stays in the DOM on the rail (faded, as the prototype does), so the item keeps its
  // accessible name and the width can animate without the text reflowing.
  return (
    <span
      className={cx(
        'block flex-none transition-[opacity,transform] duration-150 motion-reduce:transition-none',
        rail && '-translate-x-1.5 opacity-0'
      )}
    >
      {children}
    </span>
  );
}

function itemClass(active: boolean, rail: boolean) {
  return cx(itemBase, active ? itemActive : itemIdle, rail ? 'px-[13px]' : 'px-3');
}

/** The rail toggle's glyph: the prototype's `panel`. */
function PanelGlyph() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      width={21}
      height={21}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M9 5v14" />
    </svg>
  );
}

/**
 * What "More" lists (Preston, 9 Dec, round 8 item 1, replacing decision A9): spaces. Featured first,
 * then the ones the reader edits, then the ones they belong to (pending requests included), each
 * once. Signed out, featured only. The `browseSidebarVisibleSpaces` order is the one Explore's space
 * menu uses, so the two never disagree.
 */
export function leftNavMoreSpaces({
  signedIn,
  featured,
  editorOf,
  memberOf,
}: {
  signedIn: boolean;
  featured: BrowseSpaceRow[];
  editorOf: BrowseSpaceRow[];
  memberOf: BrowseSpaceRow[];
}): BrowseSpaceRow[] {
  return browseSidebarVisibleSpaces(
    signedIn ? { featured, editorOf, memberOf } : { featured, editorOf: [], memberOf: [] }
  );
}

// The menu's own viewport, taller than the design system default so the capped spaces list and the
// Links group usually fit together. It is capped by the room Radix measured on the side the menu
// opened on (less the shell's 1px borders), not by the window: the menu opens partway down the
// nav, so a window-relative cap ran it off a phone screen and cut off Links. Where there isn't
// room for everything, the whole menu scrolls.
const MORE_MENU_VIEWPORT_CLASS =
  'w-full max-h-[min(640px,calc(var(--radix-popover-content-available-height)_-_2px))] min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-white [background-clip:padding-box]';
const MORE_SPACES_LIST_CLASS = 'max-h-[min(300px,40vh)] space-y-0.5 overflow-y-auto overscroll-contain';

function MoreMenu({ rail, signedIn, spaces }: { rail: boolean; signedIn: boolean; spaces: BrowseSpaceRow[] | null }) {
  const [open, setOpen] = React.useState(false);
  const links = leftNavMoreLinks({ signedIn });
  const close = () => setOpen(false);

  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      asChild
      className="w-[260px] rounded-xl"
      viewportClassName={MORE_MENU_VIEWPORT_CLASS}
      trigger={
        <button
          type="button"
          title="More"
          aria-label="More"
          data-geo-analytics-label="Left nav More"
          data-geo-analytics-intent="open_menu"
          className={itemClass(open, rail)}
        >
          <NavIcon src={LEFT_NAV_ICON.more} />
          <ItemLabel rail={rail}>More</ItemLabel>
        </button>
      }
    >
      <div role="group" aria-label="Spaces" data-left-nav-more-spaces className="p-1.5">
        <p className="px-2.5 pt-1.5 pb-1 text-browseSection text-grey-04">Spaces</p>
        {spaces === null ? (
          <p className="px-2.5 py-2 text-browseMenu text-grey-04">Loading spaces…</p>
        ) : spaces.length === 0 ? (
          <p className="px-2.5 py-2 text-browseMenu text-grey-04">No spaces yet</p>
        ) : (
          // Its own scroll: featured alone runs to 60 spaces, which would push the Links group a
          // whole menu-height below the fold in one shared scroll.
          <div data-left-nav-more-spaces-list className={MORE_SPACES_LIST_CLASS}>
            {spaces.map(row => (
              <SpaceRowLink key={row.id} row={row} onClick={close} />
            ))}
          </div>
        )}
      </div>
      {/* Governance, for members, under the spaces. */}
      {links.length > 0 && (
        <div role="group" aria-label="Links" data-left-nav-more-links className="border-t border-grey-02 p-1.5">
          {links.map(link => {
            const props = {
              className: moreItemClass,
              'data-geo-analytics-label': `Left nav More ${link.label}`,
              onClick: close,
            };
            return link.external ? (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" {...props}>
                <span className="flex-1">{link.label}</span>
                <span aria-hidden>↗</span>
              </a>
            ) : (
              <Link key={link.href} href={link.href} {...props}>
                <span className="flex-1">{link.label}</span>
              </Link>
            );
          })}
        </div>
      )}
    </Menu>
  );
}

/** "Login or Sign up" (guest.css `.guest-login`); on the rail, the profile glyph in a 44px pill. */
export function LeftNavLoginPill({
  rail = false,
  className,
  handOff,
}: {
  rail?: boolean;
  className?: string;
  /** The drawer's: close it first, then open sign-in, so the box is not under its modal. */
  handOff?: (action: () => void) => void;
}) {
  // The sign-in box lives in a global store (`SignInBoxGate`), so this trigger holds no state and the
  // drawer unmounting it mid sign-in costs nothing.
  const { onLogin } = useGeoConnectLogin('navbar');
  return (
    <button
      type="button"
      onClick={() => (handOff ? handOff(onLogin) : onLogin())}
      aria-label="Login or Sign up"
      title={rail ? 'Login or Sign up' : undefined}
      data-geo-analytics-label="Left nav sign in"
      data-geo-analytics-intent="sign_in"
      className={cx(
        'relative grid shrink-0 place-items-center overflow-hidden rounded-[32px] bg-[#151515] text-button whitespace-nowrap text-white transition-[width,height,background-color] duration-300 ease-[cubic-bezier(.28,.75,.15,1)] hover:bg-[#333] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text motion-reduce:transition-none',
        rail ? 'h-11 w-[calc(100%-4px)] self-center' : 'h-[49px] w-full',
        className
      )}
    >
      {/* Both stay mounted and cross-fade (guest.css `.guest-login span/img`): swapping them made the
          pill an empty black bar mid-collapse while the icon loaded, and the label overflowed it. */}
      <span
        data-left-nav-login-label
        className={cx(
          'transition-[opacity,transform] duration-150 motion-reduce:transition-none',
          rail ? '-translate-x-1.5 opacity-0' : 'delay-[60ms]'
        )}
      >
        Login or Sign up
      </span>
      <img
        data-left-nav-login-icon
        src={LEFT_NAV_ICON.profile}
        alt=""
        width={24}
        height={24}
        className={cx(
          'absolute inset-0 m-auto h-6 w-6 transition-[opacity,transform] duration-150 motion-reduce:transition-none',
          !rail && 'scale-[.85] opacity-0'
        )}
      />
    </button>
  );
}

type LeftNavProps = {
  presentation?: Presentation;
  onSearch: () => void;
  /** The drawer hands these off (closes, then acts) so a dialog never opens under it. */
  onDebate?: () => void;
  /** Mobile only. */
  onClose?: () => void;
  /** Mobile only: what goes under the items (the pill signed out, Create signed in). */
  footer?: React.ReactNode;
  /** Whether the page sits in the framed panel; AppChrome's call. Defaults to the framed paths. */
  framed?: boolean;
};

/**
 * The redesigned left nav (GEO-3965, behind `exploreRedesign`): Search, Explore, Bounties, Docs,
 * Debate and More (the spaces, then the old More links), then the signed-in reader's personal space. On desktop it is 220px or a 64px icon rail
 * (`browseSidebarShownAtom`, so a page's own default, like a lobby's, still applies); on phones it is
 * the drawer's body. The account controls are not in here: `AccountCluster` sits over its foot, so
 * one instance of them survives route and viewport changes.
 */
export function LeftNav({
  presentation = 'desktop',
  onSearch,
  onDebate,
  onClose,
  footer,
  framed: framedProp,
}: LeftNavProps) {
  const mobile = presentation === 'mobile';
  const [shown, setShown] = useAtom(browseSidebarShownAtom);
  const rail = !mobile && !shown;
  const pathname = usePathname() ?? '';
  const address = useAccountAddress();
  const signedIn = !!address;
  const bountiesEnabled = useBountiesEnabled();
  const hub = useDebatesHub();
  const { data, personalSpaceId, memberOfRows } = useBrowseSidebarBackground();
  const loadedMoreSpaces = React.useMemo(
    () =>
      data
        ? leftNavMoreSpaces({ signedIn, featured: data.featured, editorOf: data.editorOf, memberOf: memberOfRows })
        : null,
    [data, memberOfRows, signedIn]
  );
  // The query's key moves from the wallet to the personal space as the account resolves, starting
  // empty each time: the menu keeps the account's last spaces through that rather than going back to
  // "Loading spaces…". Another account's are never carried over.
  const moreSpaces = useLastSettled(loadedMoreSpaces, loadedMoreSpaces === null, address ?? '');

  const isExplore = pathname === '/explore' || pathname.startsWith('/explore/');
  const isBounties = pathname === '/bounties' || pathname.startsWith('/bounties/');
  const isDoc = pathname.startsWith(`/space/${DOCUMENTATION_SPACE_ID}`);
  const docHref = NavUtils.toEntity(DOCUMENTATION_SPACE_ID, DOCUMENTATION_SPACE_ENTITY_ID);
  const toggleLabel = rail ? 'Expand navigation' : 'Collapse navigation';
  const framed = framedProp ?? isFramedPath(pathname);

  return (
    <aside
      data-left-nav={mobile ? 'mobile' : 'desktop'}
      aria-label="Workspace"
      className={cx(
        'flex shrink-0 flex-col bg-[#f9f9f9]',
        mobile
          ? 'h-full w-full overflow-hidden px-4 pt-[env(safe-area-inset-top)] pb-[max(16px,env(safe-area-inset-bottom))]'
          : cx(
              'sticky top-0 z-50 h-dvh border-r transition-[width,padding] duration-300 ease-[cubic-bezier(.28,.75,.15,1)] motion-reduce:transition-none',
              rail ? 'px-2' : 'px-4',
              // Explore's panel draws its own left edge on the gray, so a divider here would double it.
              framed ? 'border-transparent' : 'border-divider'
            )
      )}
      style={mobile ? undefined : { width: rail ? LEFT_NAV_RAIL_WIDTH_PX : LEFT_NAV_WIDTH_PX }}
    >
      {/* guest.css `.brand`: 74px, the mark on the left and the rail toggle on the right. On desktop
          the mark is taken out of the flow (`.brand a { position: absolute; left: 1px }`) so the
          toggle alone fills the row: on the 64px rail it stays inside the rail, not pushed past it
          under the head. */}
      <div
        data-left-nav-brand
        className={cx('relative flex h-[74px] shrink-0 items-center', mobile ? 'justify-between' : 'justify-end')}
      >
        <div
          data-left-nav-mark
          className={cx('transition-[opacity,transform] duration-150 motion-reduce:transition-none', {
            'absolute left-px': !mobile,
            'pointer-events-none -translate-x-1.5 opacity-0': rail,
          })}
          inert={rail}
        >
          <MobileNavbarBrand placement="navbar" size="nav" />
        </div>
        {mobile ? (
          <button
            type="button"
            aria-label="Close navigation"
            onClick={onClose}
            className="-mr-3 flex h-11 w-11 items-center justify-center rounded-lg text-[#555] hover:bg-[#efefef] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text"
          >
            {/* The prototype's drawer closes with the same panel glyph as the desktop collapse. */}
            <PanelGlyph />
          </button>
        ) : (
          <button
            type="button"
            aria-label={toggleLabel}
            title={toggleLabel}
            aria-expanded={!rail}
            onClick={() => setShown(rail)}
            data-geo-analytics-label="Left nav collapse"
            data-geo-analytics-intent={rail ? 'expand' : 'collapse'}
            className={cx(
              'flex h-8 w-5 items-center justify-center text-[#555] transition-transform duration-300 motion-reduce:transition-none',
              rail && '-translate-x-3.5'
            )}
          >
            <PanelGlyph />
          </button>
        )}
      </div>

      <div
        className="no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto pt-2.5"
        style={mobile ? undefined : { paddingBottom: `calc(var(${ACCOUNT_CLUSTER_HEIGHT_VAR}, 0px) + 12px)` }}
      >
        <nav aria-label="Main navigation" className={cx('grid gap-4', mobile && '[&>*]:min-h-11')}>
          <button
            type="button"
            title="Search"
            onClick={onSearch}
            data-geo-analytics-label="Left nav Search"
            data-geo-analytics-intent="open_search"
            className={itemClass(false, rail)}
          >
            <NavIcon src={LEFT_NAV_ICON.search} />
            <ItemLabel rail={rail}>Search</ItemLabel>
          </button>
          <Link
            href={NavUtils.toExplore()}
            title="Explore"
            aria-current={isExplore ? 'page' : undefined}
            data-geo-analytics-label="Left nav Explore"
            data-geo-analytics-intent="navigate_explore"
            className={itemClass(isExplore, rail)}
          >
            <NavIcon src={LEFT_NAV_ICON.explorer} />
            <ItemLabel rail={rail}>Explore</ItemLabel>
          </Link>
          {bountiesEnabled ? (
            <Link
              href={NavUtils.toBounties()}
              prefetch
              title="Bounties"
              aria-current={isBounties ? 'page' : undefined}
              data-geo-analytics-label="Left nav Bounties"
              data-geo-analytics-intent="navigate_bounties"
              className={itemClass(isBounties, rail)}
            >
              <NavIcon src={LEFT_NAV_ICON.bounties} />
              <ItemLabel rail={rail}>Bounties</ItemLabel>
            </Link>
          ) : null}
          <Link
            href={docHref}
            title="Docs"
            aria-current={isDoc ? 'page' : undefined}
            data-geo-analytics-label="Left nav Docs"
            data-geo-analytics-intent="navigate_docs"
            className={itemClass(isDoc, rail)}
          >
            <NavIcon src={LEFT_NAV_ICON.docs} />
            <ItemLabel rail={rail}>Docs</ItemLabel>
          </Link>
          {/* Decision A8: the in-app debates hub for everyone; the debates app moved into More. */}
          <button
            type="button"
            title="Debate"
            data-debates-hub-opener
            aria-expanded={hub.isOpen}
            onClick={onDebate ?? (() => hub.toggle())}
            data-geo-analytics-label="Left nav Debate"
            data-geo-analytics-intent="toggle_debates_hub"
            className={itemClass(hub.isOpen, rail)}
          >
            <NavIcon src={LEFT_NAV_ICON.debate} />
            <ItemLabel rail={rail}>Debate</ItemLabel>
          </button>
          <MoreMenu rail={rail} signedIn={signedIn} spaces={moreSpaces} />
        </nav>

        {/* The spaces moved into More (round 8 item 1); the personal space stays out here. */}
        {signedIn && !rail ? (
          <div className="mt-4">
            <PersonalSpaceNavLink personalSpaceId={personalSpaceId} navigationSource="left_nav_primary" />
          </div>
        ) : null}
      </div>

      {mobile && footer ? <div className="flex shrink-0 flex-col gap-3 pt-3">{footer}</div> : null}
    </aside>
  );
}
