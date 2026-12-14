'use client';

import * as React from 'react';

import cx from 'classnames';
import { usePathname } from 'next/navigation';

import { useHydrated } from '~/core/hooks/use-hydrated';
import { NavUtils } from '~/core/utils/utils';
import { useAccountAddress } from '~/core/wallet/account-readiness';
import { usePrivy } from '~/core/wallet/auth-hooks';
import { hasPersistedPrivySession } from '~/core/wallet/privy-session';

import { FallbackImage } from '~/design-system/fallback-image';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';

import { useBrowseSidebarBackground } from '~/partials/browse-sidebar/use-browse-sidebar-background';

import { BROWSER_LINKS, FEATURED_SPACES, type PanelSpace, browserSpaceHref } from './browser-links';
import {
  BountiesIcon,
  BrandMark,
  CollectionsIcon,
  CuratorsIcon,
  DebatesIcon,
  ExploreIcon,
  FindDebateIcon,
  LobbiesIcon,
  SearchIcon,
} from './panel-icons';
import { useHubEntries } from './use-hub-entry';

/** The account slot's height, published by `DebatesAccount`: the panel's scroll area stops above it. */
export const DEBATES_ACCOUNT_HEIGHT_VAR = '--debates-account-height';

// The browser app's `RootTabButtonIdle` and `RootTabButtonActive`, with its light colours.
const PRESSABLE_CLASS =
  'transition-[background-color,scale] duration-150 ease-out active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-text motion-reduce:transition-none';
const ITEM_CLASS = cx(
  'flex min-h-10 w-full shrink-0 items-center gap-2.5 rounded-[10px] px-3 py-1.5 text-left',
  PRESSABLE_CLASS
);
const IDLE_CLASS = 'text-[#050608] hover:bg-[#f3f4f6] active:bg-[#e5e7eb]';
const ACTIVE_CLASS = 'bg-[#f3f4f6] text-[#111827]';
const LABEL_CLASS = 'min-w-0 flex-1 truncate text-[15px] leading-[22px] tracking-[-0.015em]';

function itemClass(active = false) {
  return cx(ITEM_CLASS, active ? ACTIVE_CLASS : IDLE_CLASS);
}

function ItemLabel({ active = false, children }: { active?: boolean; children: React.ReactNode }) {
  return <span className={cx(LABEL_CLASS, active ? 'font-semibold' : 'font-medium')}>{children}</span>;
}

/** On the feed, Debates goes back to its top: the page is already here. */
export function scrollFeedToTop(event: React.MouseEvent) {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return;
  event.preventDefault();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function BrowserItem({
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
      data-geo-analytics-label={`Left nav ${label}`}
      data-geo-analytics-intent={intent}
      className={itemClass()}
    >
      {icon}
      <ItemLabel>{label}</ItemLabel>
    </a>
  );
}

/**
 * The debates app's side panel, drawn as the browser app's (`RailNavShell`) so the two read as one
 * product: 216px of white beside a hairline, never collapsed. Explore, Collections, Bounties,
 * Curators and the spaces are the browser app's own pages; Debates is this app. The account slot is
 * `DebatesAccount`, which sits over the foot so one instance serves the phone too.
 */
export function DebatesPanel({ onSearch, className }: { onSearch: () => void; className?: string }) {
  const onExplore = usePathname() === '/explore';
  const { isOpen, findADebate, lobbies } = useHubEntries();

  return (
    <aside
      data-debates-panel
      aria-label="Workspace"
      className={cx(
        'sticky top-0 z-50 h-dvh w-[216px] shrink-0 flex-col border-r border-[#cfd5de] bg-white font-redesign text-[#050608]',
        className
      )}
      style={{ paddingBottom: `var(${DEBATES_ACCOUNT_HEIGHT_VAR}, 69px)` }}
    >
      <nav
        aria-label="Primary"
        className="no-scrollbar flex min-h-0 flex-1 flex-col gap-1.5 overflow-x-hidden overflow-y-auto px-3 py-4"
      >
        <a
          href={BROWSER_LINKS.explore}
          aria-label="Geo"
          data-geo-analytics-label="Geo logo"
          data-geo-analytics-intent="navigate_explore"
          className={cx(
            'flex h-[41px] w-full shrink-0 items-center gap-1.5 rounded-[10px] pt-1.5 pr-2.5 pb-3.5 pl-2.5',
            PRESSABLE_CLASS
          )}
        >
          <BrandMark />
          <span aria-hidden className="text-[21px] leading-[21px] font-medium tracking-[-0.03em]">
            Geo
          </span>
        </a>
        <div className="flex shrink-0 flex-col gap-1">
          <BrowserItem
            href={BROWSER_LINKS.explore}
            label="Explore"
            intent="navigate_explore"
            icon={<ExploreIcon size={18} />}
          />
          <BrowserItem
            href={BROWSER_LINKS.collections}
            label="Collections"
            intent="navigate_collections"
            icon={<CollectionsIcon size={18} />}
          />
        </div>
        <BrowserItem
          href={BROWSER_LINKS.bounties}
          label="Bounties"
          intent="navigate_bounties"
          icon={<BountiesIcon size={18} />}
        />
        <BrowserItem
          href={BROWSER_LINKS.curators}
          label="Curators"
          intent="navigate_curators"
          icon={<CuratorsIcon size={18} />}
        />
        {/* The whole app is this item, so it stays highlighted on every page. */}
        <Link
          href={NavUtils.toExplore()}
          onClick={onExplore ? scrollFeedToTop : undefined}
          aria-current={onExplore ? 'page' : 'true'}
          data-geo-analytics-label="Left nav Debates"
          data-geo-analytics-intent="navigate_debates"
          className={itemClass(true)}
        >
          <DebatesIcon size={18} />
          <ItemLabel active>Debates</ItemLabel>
        </Link>
        <button
          type="button"
          onClick={onSearch}
          data-geo-analytics-label="Left nav Search"
          data-geo-analytics-intent="open_search"
          className={itemClass()}
        >
          <SearchIcon size={18} />
          <ItemLabel>Search</ItemLabel>
          <kbd
            aria-hidden
            className="shrink-0 rounded-[6px] border border-[#cfd5de] bg-white px-1.5 py-0.5 font-mono text-[11px] leading-[14px] font-medium text-[#1a1f29]"
          >
            ⌘K
          </kbd>
        </button>

        <div className="mt-1.5 flex shrink-0 flex-col gap-1.5 border-t border-[#cfd5de] pt-2">
          <button
            type="button"
            data-debates-hub-opener
            aria-label={findADebate.label}
            aria-expanded={isOpen}
            onClick={findADebate.onPress}
            data-geo-analytics-label="Left nav Find a debate"
            data-geo-analytics-intent="toggle_debates_hub"
            className={itemClass()}
          >
            <FindDebateIcon size={18} />
            <ItemLabel>Find a debate</ItemLabel>
            {findADebate.count > 0 ? (
              <span className="shrink-0 rounded-full bg-[#111827] px-1.5 text-[11px] leading-[18px] font-semibold text-white">
                {findADebate.count}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            data-debates-hub-opener
            aria-label={lobbies.label}
            aria-expanded={isOpen}
            onClick={lobbies.onPress}
            data-geo-analytics-label="Left nav Lobbies"
            data-geo-analytics-intent="toggle_debates_hub"
            className={itemClass()}
          >
            <LobbiesIcon size={18} />
            <ItemLabel>Lobbies</ItemLabel>
            {lobbies.liveLabel ? <LiveChip label={lobbies.liveLabel} /> : null}
          </button>
        </div>

        <PanelSpaces />
      </nav>
    </aside>
  );
}

function LiveChip({ label }: { label: string }) {
  return (
    <span className="inline-flex h-5 shrink-0 items-center gap-[5px] rounded-full bg-green px-2 text-[11px] font-semibold text-[#111827]">
      <span className="size-1.5 animate-pulse-strong rounded-full bg-current motion-reduce:animate-none" />
      {label}
    </span>
  );
}

/**
 * "My spaces" signed in, the browser app's featured ones signed out. The server can't tell which, so
 * it draws rows of the same height until the browser does.
 */
function PanelSpaces() {
  const hydrated = useHydrated();
  const { ready, authenticated } = usePrivy();
  const address = useAccountAddress();
  // Mounted on every page: it also fills the cache other surfaces read (see the hook).
  const { data, memberOfRows } = useBrowseSidebarBackground();
  const signedIn = !!address || authenticated;

  const editorOf = data?.editorOf;
  const mine = React.useMemo(() => {
    if (!editorOf) return null;
    const seen = new Set<string>();
    const spaces: PanelSpace[] = [];
    for (const row of [...editorOf, ...memberOfRows]) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      spaces.push({ id: row.id, name: row.name, href: browserSpaceHref(row.id), cover: row.image });
    }
    return spaces;
  }, [editorOf, memberOfRows]);

  const pending = !hydrated || (!signedIn && !ready && hasPersistedPrivySession()) || (signedIn && mine === null);
  // As in the browser app: a signed-in reader with no spaces sees the featured ones.
  const showMine = signedIn && !!mine?.length;

  return (
    <div className="mt-1.5 flex shrink-0 flex-col gap-1.5 border-t border-[#cfd5de] pt-3">
      <p className="px-3 py-1 text-[12px] leading-4 font-medium tracking-[0.01em] text-[#1a1f29]">
        {pending ? 'Spaces' : showMine ? 'My spaces' : 'Featured spaces'}
      </p>
      {pending
        ? FEATURED_SPACES.map(space => (
            <div key={space.id} aria-hidden data-space-skeleton className="flex h-10 items-center gap-2.5 px-3">
              <span className="size-5 rounded-[5px] bg-[#f3f4f6]" />
              <span className="h-3 w-20 rounded bg-[#f3f4f6]" />
            </div>
          ))
        : (showMine ? mine! : FEATURED_SPACES).map(space => <SpaceItem key={space.id} space={space} />)}
    </div>
  );
}

function SpaceItem({ space }: { space: PanelSpace }) {
  return (
    <a href={space.href} data-geo-analytics-label="Left nav space" className={itemClass()}>
      <span className="relative grid size-5 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-[#f3f4f6] text-[11px] font-semibold text-[#1a1f29]">
        {space.cover ? (
          <FallbackImage value={space.cover} sizes="20px" className="object-cover" />
        ) : (
          space.name.trim().slice(0, 1)
        )}
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] leading-5 font-medium tracking-[-0.015em]">
        {space.name}
      </span>
    </a>
  );
}
