'use client';

import * as React from 'react';

import cx from 'classnames';
import { useAtom, useAtomValue } from 'jotai';
import { usePathname } from 'next/navigation';

import { personalSpaceViewed } from '~/core/analytics';
import { useBountiesEnabled } from '~/core/bounties/config';
import { DOCUMENTATION_SPACE_ENTITY_ID, DOCUMENTATION_SPACE_ID } from '~/core/constants';
import { useDebatesHub } from '~/core/debates/matchmaking/use-debates-hub';
import { useGeoProfile } from '~/core/hooks/use-geo-profile';
import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';
import { featureFlagsAtom } from '~/core/state/feature-flags';
import { usePendingPersonalSpace } from '~/core/state/pending-personal-space';
import { NavUtils } from '~/core/utils/utils';
import { useGeoConnectLogin } from '~/core/wallet';
import { useAccountAddress } from '~/core/wallet/account-readiness';

import { Avatar } from '~/design-system/avatar';
import { FallbackImage } from '~/design-system/fallback-image';
import { Close } from '~/design-system/icons/close';
import { Menu } from '~/design-system/menu';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';

import { CollapsibleSection, SpaceRowLink } from '~/partials/browse-sidebar/browse-sidebar';
import { useBrowseSidebarBackground } from '~/partials/browse-sidebar/use-browse-sidebar-background';
import { MobileNavbarBrand } from '~/partials/navbar/mobile-navbar-brand';
import { avatarAtom } from '~/partials/onboarding/onboarding-atoms';

import { LEFT_NAV_ICON, leftNavMoreLinks } from './left-nav-links';

/** guest.css `--side`: 220px open, 64px as an icon rail. */
export const LEFT_NAV_WIDTH_PX = 220;
export const LEFT_NAV_RAIL_WIDTH_PX = 64;

/** The bottom bar's height, published by `AccountCluster` so the scroll area can clear it. */
export const ACCOUNT_CLUSTER_HEIGHT_VAR = '--account-cluster-height';
/** Its width, which the phone head's breadcrumb stops short of. */
export const ACCOUNT_CLUSTER_WIDTH_VAR = '--account-cluster-width';

// guest.css `.nlink`: 36px tall, 12px in (13px on the rail), 13px gap, 8px radius, #444 at 500/15px.
const itemBase =
  'group/nav-item flex h-9 min-h-9 w-full shrink-0 items-center gap-[13px] overflow-hidden rounded-lg text-left font-[family-name:var(--font-geist-medium)] text-[15px] leading-none font-medium tracking-[-0.42px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text';
const itemIdle = 'text-[#444] hover:bg-[#efefef]';
const itemActive = 'bg-[#efefef] text-text';
// The design system's `MenuItem` look, as plain links: it has no way to open in a new tab.
const moreItemClass =
  'flex w-full items-center gap-2 rounded px-3 py-2.5 text-button text-text hover:bg-grey-01 focus-visible:bg-grey-01 focus-visible:outline-none mobile:min-h-11';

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
 * Feature flags is for the people who already use them (decision A9 says admins). There is no
 * client-side admin role, and the page itself is public, so the item shows once a browser has set
 * any flag: the testers and the team, and nobody who has never been there.
 */
function useShowsFeatureFlags() {
  const stored = useAtomValue(featureFlagsAtom);
  return Object.keys(stored ?? {}).length > 0;
}

function MoreMenu({ rail, signedIn }: { rail: boolean; signedIn: boolean }) {
  const [open, setOpen] = React.useState(false);
  const showFeatureFlags = useShowsFeatureFlags();
  const links = leftNavMoreLinks({ signedIn, showFeatureFlags });

  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      asChild
      className="w-[220px] rounded-xl"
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
      {links.map(link => {
        const props = {
          className: moreItemClass,
          'data-geo-analytics-label': `Left nav More ${link.label}`,
          onClick: () => setOpen(false),
        };
        return link.external ? (
          <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" {...props}>
            <span className="flex-1">{link.label}</span>
            <span aria-hidden className="text-grey-04">
              ↗
            </span>
          </a>
        ) : (
          <Link key={link.href} href={link.href} {...props}>
            <span className="flex-1">{link.label}</span>
          </Link>
        );
      })}
    </Menu>
  );
}

function PersonalSpaceLink({ personalSpaceId }: { personalSpaceId: string | null }) {
  const address = useAccountAddress() ?? undefined;
  const { profile } = useGeoProfile(address);
  const { isPending, topicId } = usePendingPersonalSpace();
  const pendingAvatar = useAtomValue(avatarAtom);
  const pathname = usePathname() ?? '';
  // Optimistic: link to the navigable `pending:` page until the real spaceId lands.
  const href = personalSpaceId
    ? NavUtils.toSpace(personalSpaceId)
    : isPending && topicId
      ? `/space/pending/${topicId}`
      : null;
  if (!href) return null;
  const avatar = profile?.avatarUrl || (isPending ? pendingAvatar : '');

  return (
    <Link
      href={href}
      className={cx(
        'flex items-center gap-3 rounded-lg p-2.5 text-browseMenu font-normal not-italic',
        pathname === href ? 'bg-divider text-text' : 'text-text hover:bg-grey-01'
      )}
      onClick={() => {
        if (personalSpaceId) {
          personalSpaceViewed(personalSpaceId, { navigation_source: 'browse_sidebar_primary', page_path: pathname });
        }
      }}
    >
      <span className="relative h-4 w-4 shrink-0 overflow-hidden rounded-[4px] bg-grey-01">
        {avatar ? (
          <FallbackImage value={avatar} sizes="32px" className="object-cover" />
        ) : (
          <Avatar size={16} avatarUrl={null} value={address ?? personalSpaceId ?? topicId ?? ''} square />
        )}
      </span>
      <span>Personal space</span>
    </Link>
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
        'relative grid shrink-0 place-items-center overflow-hidden rounded-[32px] bg-[#151515] font-[family-name:var(--font-geist-medium)] text-[15px] font-medium tracking-[-0.35px] whitespace-nowrap text-white transition-colors hover:bg-[#333] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text',
        rail ? 'h-11 w-[calc(100%-4px)] self-center' : 'h-[49px] w-full',
        className
      )}
    >
      {rail ? <img src={LEFT_NAV_ICON.profile} alt="" width={24} height={24} /> : <span>Login or Sign up</span>}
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
};

/**
 * The redesigned left nav (GEO-3965, behind `exploreRedesign`): Search, Explorer, Bounties, Docs,
 * Debate and More, then the signed-in reader's spaces. On desktop it is 220px or a 64px icon rail
 * (`browseSidebarShownAtom`, so a page's own default, like a lobby's, still applies); on phones it is
 * the drawer's body. The account controls are not in here: `AccountCluster` sits over its foot, so
 * one instance of them survives route and viewport changes.
 */
export function LeftNav({ presentation = 'desktop', onSearch, onDebate, onClose, footer }: LeftNavProps) {
  const mobile = presentation === 'mobile';
  const [shown, setShown] = useAtom(browseSidebarShownAtom);
  const rail = !mobile && !shown;
  const pathname = usePathname() ?? '';
  const address = useAccountAddress();
  const signedIn = !!address;
  const bountiesEnabled = useBountiesEnabled();
  const hub = useDebatesHub();
  const { data, personalSpaceId, memberOfRows } = useBrowseSidebarBackground();

  const isExplore = pathname === '/explore' || pathname.startsWith('/explore/');
  const isBounties = pathname === '/bounties' || pathname.startsWith('/bounties/');
  const isDoc = pathname.startsWith(`/space/${DOCUMENTATION_SPACE_ID}`);
  const docHref = NavUtils.toEntity(DOCUMENTATION_SPACE_ID, DOCUMENTATION_SPACE_ENTITY_ID);
  const toggleLabel = rail ? 'Expand navigation' : 'Collapse navigation';

  return (
    <aside
      data-left-nav={mobile ? 'mobile' : 'desktop'}
      aria-label="Workspace"
      className={cx(
        'flex shrink-0 flex-col bg-[#f9f9f9]',
        mobile
          ? 'h-full w-full overflow-hidden px-4 pt-[env(safe-area-inset-top)] pb-[max(16px,env(safe-area-inset-bottom))]'
          : cx(
              'sticky top-0 z-50 h-dvh border-r border-divider transition-[width,padding] duration-300 ease-[cubic-bezier(.28,.75,.15,1)] motion-reduce:transition-none',
              rail ? 'px-2' : 'px-4'
            )
      )}
      style={mobile ? undefined : { width: rail ? LEFT_NAV_RAIL_WIDTH_PX : LEFT_NAV_WIDTH_PX }}
    >
      {/* guest.css `.brand`: 74px, the mark on the left and the rail toggle on the right. */}
      <div className="relative flex h-[74px] shrink-0 items-center justify-between">
        <div
          className={cx('transition-[opacity,transform] duration-150 motion-reduce:transition-none', {
            'pointer-events-none -translate-x-1.5 opacity-0': rail,
          })}
          inert={rail}
        >
          <MobileNavbarBrand placement="navbar" />
        </div>
        {mobile ? (
          <button
            type="button"
            aria-label="Close navigation"
            onClick={onClose}
            className="-mr-3 flex h-11 w-11 items-center justify-center rounded-lg text-[#555] hover:bg-[#efefef] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text"
          >
            <Close />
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
            title="Explorer"
            aria-current={isExplore ? 'page' : undefined}
            data-geo-analytics-label="Left nav Explorer"
            data-geo-analytics-intent="navigate_explore"
            className={itemClass(isExplore, rail)}
          >
            <NavIcon src={LEFT_NAV_ICON.explorer} />
            <ItemLabel rail={rail}>Explorer</ItemLabel>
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
          <MoreMenu rail={rail} signedIn={signedIn} />
        </nav>

        {signedIn && !rail ? (
          <div className="mt-4">
            <PersonalSpaceLink personalSpaceId={personalSpaceId} />
            {!data ? (
              <p className="mt-4 px-2 text-browseMenu text-grey-04 not-italic">Loading spaces…</p>
            ) : (
              <>
                <CollapsibleSection title="Featured spaces" hidden={data.featured.length === 0}>
                  {data.featured.map(row => (
                    <SpaceRowLink key={row.id} row={row} />
                  ))}
                </CollapsibleSection>
                <CollapsibleSection title="Editor of" hidden={data.editorOf.length === 0}>
                  {data.editorOf.map(row => (
                    <SpaceRowLink key={row.id} row={row} />
                  ))}
                </CollapsibleSection>
                <CollapsibleSection title="Member of" hidden={memberOfRows.length === 0}>
                  {memberOfRows.map(row => (
                    <SpaceRowLink key={row.id} row={row} />
                  ))}
                </CollapsibleSection>
              </>
            )}
          </div>
        ) : null}
      </div>

      {mobile && footer ? <div className="flex shrink-0 flex-col gap-3 pt-3">{footer}</div> : null}
    </aside>
  );
}
