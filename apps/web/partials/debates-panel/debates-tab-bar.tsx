'use client';

import * as React from 'react';

import cx from 'classnames';
import { useAtomValue } from 'jotai';
import { usePathname } from 'next/navigation';

import { BOTTOM_STACK, useAppBottomInset } from '~/core/app-bottom-inset';
import { hubClosesOnArrivalAt } from '~/core/debates/matchmaking/hub-navigation';
import { useGraphExplorerActive } from '~/core/graph-explorer/use-graph-explorer-active';
import { isSpaceCallPath } from '~/core/space-calls/routes';
import { NavUtils } from '~/core/utils/utils';

import { PrefetchLink as Link } from '~/design-system/prefetch-link';

import { BROWSER_LINKS } from './browser-links';
import { scrollFeedToTop } from './debates-panel';
import { BountiesIcon, CollectionsIcon, DebatesIcon, ExploreIcon } from './panel-icons';
import { debateFullscreenActiveAtom, rankingFullscreenActiveAtom } from '~/atoms';

/**
 * Pages that fill the phone's screen with something live: a debate, a rematch, a lobby or a room,
 * and a call. The hub keeps off the first four by the same rule. Power tools fills it too, below the
 * navbar, with table controls on the bottom edge.
 */
export function tabBarHiddenAt(pathname: string) {
  return (
    hubClosesOnArrivalAt(pathname) ||
    isSpaceCallPath(pathname) ||
    /^\/space\/[^/]+\/community\/call\/[^/]+\/?$/.test(pathname) ||
    /^\/space\/[^/]+\/[^/]+\/power-tools\/?$/.test(pathname)
  );
}

const TAB_CLASS =
  'flex min-h-[54px] min-w-0 flex-1 flex-col items-center justify-center gap-[3px] rounded-[10px] px-1 pt-1.5 pb-0.5 text-[11px] leading-[14px] transition-[background-color,scale] duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text active:scale-[0.97] motion-reduce:transition-none';
const IDLE_TAB_CLASS = 'font-medium text-[#050608] active:bg-[#e5e7eb]';

/**
 * The browser app's phone tab bar, below 900px. Everything pinned to the bottom edge clears it through
 * `--app-tab-bar-height` (styles.css), set only while the bar is in the page.
 */
export function DebatesTabBar() {
  const pathname = usePathname() ?? '';
  const ranking = useAtomValue(rankingFullscreenActiveAtom);
  // The full-screen player, whichever route opened it.
  const player = useAtomValue(debateFullscreenActiveAtom);
  const graph = useGraphExplorerActive();
  if (tabBarHiddenAt(pathname) || ranking || player || graph) return null;
  return <TabBar onExplore={pathname === '/explore'} />;
}

function TabBar({ onExplore }: { onExplore: boolean }) {
  const ref = React.useRef<HTMLElement>(null);
  const [height, setHeight] = React.useState(0);

  // Measured, so the safe area counts, and 0 from 900px, where the bar is not displayed.
  React.useLayoutEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useAppBottomInset('debates-tab-bar', height, height > 0, BOTTOM_STACK.tabBar);

  return (
    <nav
      ref={ref}
      aria-label="Tabs"
      data-debates-tab-bar
      className="fixed inset-x-0 bottom-0 z-[60] flex gap-1 border-t border-[#cfd5de] bg-white px-1.5 pt-[11px] pb-[calc(2px+env(safe-area-inset-bottom))] font-redesign debates-wide:hidden"
    >
      <BrowserTab
        href={BROWSER_LINKS.explore}
        label="Explore"
        intent="navigate_explore"
        icon={<ExploreIcon size={22} />}
      />
      <BrowserTab
        href={BROWSER_LINKS.collections}
        label="Collections"
        intent="navigate_collections"
        icon={<CollectionsIcon size={22} />}
      />
      <BrowserTab
        href={BROWSER_LINKS.bounties}
        label="Bounties"
        intent="navigate_bounties"
        icon={<BountiesIcon size={22} />}
      />
      <Link
        href={NavUtils.toExplore()}
        onClick={onExplore ? scrollFeedToTop : undefined}
        aria-current={onExplore ? 'page' : 'true'}
        data-geo-analytics-label="Tab bar Debates"
        data-geo-analytics-intent="navigate_debates"
        className={cx(TAB_CLASS, 'bg-[#f3f4f6] font-semibold text-[#111827]')}
      >
        <DebatesIcon size={22} />
        <span className="max-w-full truncate">Debates</span>
      </Link>
    </nav>
  );
}

function BrowserTab({
  href,
  label,
  intent,
  icon,
}: {
  href: string;
  label: string;
  intent: string;
  icon: React.ReactNode;
}) {
  return (
    <a
      href={href}
      data-geo-analytics-label={`Tab bar ${label}`}
      data-geo-analytics-intent={intent}
      className={cx(TAB_CLASS, IDLE_TAB_CLASS)}
    >
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </a>
  );
}
