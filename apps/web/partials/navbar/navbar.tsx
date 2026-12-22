'use client';

import * as React from 'react';

import cx from 'classnames';
import { usePathname } from 'next/navigation';

import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { useIsPhoneLayout } from '~/core/hooks/use-is-phone-layout';
import { NavUtils } from '~/core/utils/utils';

import { ClientOnly } from '~/design-system/client-only';
import { GeoLogoLarge } from '~/design-system/icons/geo-logo-large';
import { NavigationMenu } from '~/design-system/icons/navigation-menu';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';

import { MobileNavbarBrand } from './mobile-navbar-brand';
import { NavbarClientActions } from './navbar-client-actions';
import { NavbarSpaceMetadata } from './navbar-space-metadata';

interface Props {
  browseOpen?: boolean;
  browseButtonRef?: React.Ref<HTMLButtonElement>;
  navbarRef?: React.Ref<HTMLElement>;
  onBrowseClick: () => void;
  onSearchClick: () => void;
  hideLogo?: boolean;
  showBrowseButton?: boolean;
  /**
   * `exploreRedesign` (GEO-3965): the account controls moved to `AccountCluster` and search to the
   * left nav, so the bar keeps ☰, the mark and the breadcrumb. On /explore it is not drawn at all:
   * Explore's feed head (GEO-3966) takes its place, ☰ included.
   */
  redesign?: boolean;
  className?: string;
  /** On the mark, where `className` is on the bar. */
  logoClassName?: string;
}

export function Navbar({
  browseOpen = false,
  browseButtonRef,
  navbarRef,
  onBrowseClick,
  onSearchClick,
  hideLogo = false,
  showBrowseButton = true,
  redesign = false,
  className,
  logoClassName,
}: Props) {
  const isExplore = usePathname() === '/explore' && !redesign;
  const isPhone = useIsPhoneLayout();
  const compact = isExplore && isPhone;
  const browseButton = showBrowseButton ? (
    <button
      ref={browseButtonRef}
      type="button"
      aria-label="Open browse menu"
      aria-haspopup="dialog"
      aria-expanded={browseOpen}
      aria-controls="mobile-browse-drawer"
      onClick={onBrowseClick}
      className="-my-1 -ml-3 hidden h-11 w-11 shrink-0 items-center justify-center rounded-lg text-grey-04 transition-colors hover:bg-grey-01 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text active:bg-divider mobile:flex"
    >
      <NavigationMenu />
    </button>
  ) : null;

  return (
    <nav
      ref={navbarRef}
      tabIndex={-1}
      data-app-navbar
      className={cx(
        // Under the redesign, a framed page (Explore's panel) holds the bar below its top gutter.
        redesign ? 'top-[var(--app-frame-top,0px)]' : 'top-0',
        'sticky z-60 flex h-11 w-full items-center justify-between gap-1 border-b border-divider bg-white px-4 py-1 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text',
        isExplore ? 'md:gap-0 md:border-0 md:py-0' : 'max-[359px]:gap-0 max-[359px]:px-2',
        // The account cluster sits over the bar's right end on a phone (GEO-3965).
        redesign && 'mobile:pr-[calc(var(--account-cluster-width,0px)+8px)]',
        className
      )}
    >
      {isExplore ? (
        <div className="hidden min-w-0 items-center md:flex">
          {compact && IS_DEBATES_APP ? browseButton : null}
          <MobileNavbarBrand placement="navbar" />
        </div>
      ) : null}
      {/* `min-w-0` so this side is what gives when the bar is tight. Without it a flex child will
          not shrink below its content, so on a narrow phone the two groups fought and the controls
          on the right -- the only route to an account since they came back on mobile -- were the
          ones pushed out. The breadcrumb truncating is the right thing to lose. */}
      {!compact ? (
        <div
          className={cx(
            'flex min-w-0 items-center gap-8 max-[359px]:gap-2! mobile:gap-2 md:gap-4',
            isExplore && 'md:hidden'
          )}
        >
          {browseButton}
          {/* The mark holds its size (`shrink-0`) so the squeeze lands on the breadcrumb text. */}
          {hideLogo ? null : (
            <Link
              href={NavUtils.toExplore()}
              aria-label="Geo"
              className={cx('shrink-0', showBrowseButton && 'mobile:hidden', logoClassName)}
            >
              <GeoLogoLarge />
            </Link>
          )}
          <NavbarSpaceMetadata />
        </div>
      ) : null}

      {/* Hide navbar actions until we are on the client. This is because our account state only exists
          on the client due to the nature of wallets. By having different client and server states
          on first render we trigger hydration errors.

          One possible solution is to track login state as a cookie, but for now we don't track any
          login state on the server.

          We encapsulate the search in the ClientOnly even though its not dependent on account state so
          we don't get any layout shift when the navbar actions appear.
      */}
      {/* `shrink-0`: these are fixed-size controls with touch targets to keep. At the 320px floor,
          compact padding and gaps here and in the nested action rows make the fixed controls fit;
          the breadcrumb remains the only content allowed to shrink. */}
      {redesign ? null : (
        <ClientOnly>
          <div className="shrink-0">
            <NavbarClientActions compact={compact} onSearchClick={onSearchClick} />
          </div>
        </ClientOnly>
      )}
    </nav>
  );
}
