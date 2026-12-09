'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import type { GeoSearchResult } from '~/core/io/geodb';
import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import { SPACE_APP_CHAT_TAB, SpaceAppChatSection, useSpaceAppChat } from './space-app-chat';
import { SpaceShareButton, type SpaceSharePayload } from './space-share-dialog';

export interface SpaceAppTab<TId extends string = string> {
  readonly id: TId;
  readonly label: string;
  readonly badge?: string;
}

export interface SpaceAppHeaderProps<TId extends string = string> {
  title: string;
  /** Optional server-rendered Editors / Members / Join social bar. */
  socialHeader?: React.ReactNode;
  /** Scoped live search handler (omit to hide the search box). */
  onSearch?: (query: string, signal?: AbortSignal) => Promise<GeoSearchResult[]>;
  searchPlaceholder?: string;
  searchAriaLabel?: string;
  searchingLabel?: string;
  emptySearchLabel?: (query: string) => string;
  /** Share payload for the circular share button in the header. */
  sharePayload?: SpaceSharePayload;
  /** Optional primary action button rendered beside Share (e.g. "+ Create trip", "+ New list"). */
  primaryAction?: React.ReactNode;
  tabs: readonly SpaceAppTab<TId>[];
  activeTab: TId;
  onSelectTab: (tab: TId) => void;
  navAriaLabel?: string;
}

/**
 * Reusable Space App header shared across bespoke consumer Space experiences:
 * Space title, social Editor/Member/Join bar, scoped live Knowledge API search, Share sheet,
 * optional primary CTA, and horizontal tab bar. Adds the linked Gaia space's Chat tab when
 * `SpaceAppChatProvider` offers one, and renders the chat below itself while it is open.
 */
export function SpaceAppHeader<TId extends string = string>({
  title,
  socialHeader,
  onSearch,
  searchPlaceholder = 'Search…',
  searchAriaLabel,
  searchingLabel = 'Searching…',
  emptySearchLabel = q => `No results found for “${q}”`,
  sharePayload,
  primaryAction,
  tabs,
  activeTab,
  onSelectTab,
  navAriaLabel,
}: SpaceAppHeaderProps<TId>) {
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<GeoSearchResult[]>([]);
  const [isSearching, setIsSearching] = React.useState(false);
  const [isOpen, setIsOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const chat = useSpaceAppChat();
  // Chat is the header's own tab, after the app's; while open no app tab is active.
  const shownTabs: readonly SpaceAppTab[] = chat
    ? [...tabs, { id: SPACE_APP_CHAT_TAB, label: 'Chat', badge: chat.badge ?? undefined }]
    : tabs;
  const shownActiveTab: string = chat?.open ? SPACE_APP_CHAT_TAB : activeTab;
  const selectTab = (tab: SpaceAppTab) => {
    if (chat && tab === shownTabs[tabs.length]) {
      if (!chat.open) chat.openChat();
      return;
    }
    if (chat?.open) chat.closeChat(() => onSelectTab(tab.id as TId));
    else onSelectTab(tab.id as TId);
  };

  // On a phone the tab bar scrolls: keep the active tab (e.g. Chat, last, from a link) in view.
  const navRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!nav || !active) return;
    if (active.offsetLeft < nav.scrollLeft) nav.scrollLeft = active.offsetLeft;
    else if (active.offsetLeft + active.offsetWidth > nav.scrollLeft + nav.clientWidth) {
      nav.scrollLeft = active.offsetLeft + active.offsetWidth - nav.clientWidth;
    }
  }, [shownActiveTab]);

  React.useEffect(() => {
    if (!onSearch) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsSearching(true);
      onSearch(trimmed, controller.signal)
        .then(items => {
          if (!controller.signal.aborted) {
            setResults(items);
            setIsSearching(false);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setResults([]);
            setIsSearching(false);
          }
        });
    }, 220);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, onSearch]);

  React.useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  return (
    <>
      <header className="border-b border-divider bg-white">
        <div className="mx-auto max-w-[1200px] px-6 pt-6 pb-0 mobile:px-4">
          <div className="flex items-end justify-between gap-6 lg:flex-col lg:items-stretch lg:gap-4">
            <div className="max-w-[640px] min-w-0">
              <h1 className="m-0 text-[34px] leading-[1.1] font-semibold tracking-[-0.025em] text-text mobile:text-[28px]">
                {title}
              </h1>
              {/* Empty when the social bar renders nothing (an unlinked app). */}
              {socialHeader && <div className="mt-2.5 empty:hidden">{socialHeader}</div>}
            </div>

            <div className="flex shrink-0 items-center gap-2.5 mobile:flex-col mobile:items-stretch lg:w-full">
              {onSearch && (
                <div
                  ref={containerRef}
                  data-space-surface="search"
                  className="relative w-[320px] shrink-0 mobile:w-full lg:flex-1"
                >
                  <div className="flex h-10 items-center gap-2 rounded-full border border-grey-02 bg-grey-01/60 px-3.5 transition-all focus-within:border-ctaPrimary focus-within:bg-white focus-within:ring-2 focus-within:ring-ctaPrimary/15">
                    <svg
                      aria-hidden
                      viewBox="0 0 20 20"
                      fill="none"
                      className="h-4 w-4 shrink-0 text-grey-04"
                      stroke="currentColor"
                      strokeWidth="1.8"
                    >
                      <circle cx="9" cy="9" r="6.25" />
                      <path d="M13.8 13.8L17.5 17.5" strokeLinecap="round" />
                    </svg>
                    <input
                      type="search"
                      value={query}
                      onFocus={() => setIsOpen(true)}
                      onChange={event => {
                        setQuery(event.target.value);
                        setIsOpen(true);
                      }}
                      placeholder={searchPlaceholder}
                      aria-label={searchAriaLabel ?? `Search ${title}`}
                      className="h-full w-full bg-transparent text-[13.5px] text-text outline-none placeholder:text-grey-04"
                    />
                    {isSearching && (
                      <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-ctaPrimary/25 border-t-ctaPrimary" />
                    )}
                  </div>

                  {isOpen && query.trim().length >= 2 && (
                    <div
                      className={cx(
                        TEMPLATE_CARD_SURFACE,
                        'absolute top-[calc(100%+8px)] right-0 left-0 z-40 max-h-[380px] overflow-y-auto p-1.5'
                      )}
                    >
                      {isSearching && results.length === 0 ? (
                        <p className="m-0 px-3 py-4 text-center text-[13px] text-grey-04">{searchingLabel}</p>
                      ) : results.length === 0 ? (
                        <p className="m-0 px-3 py-4 text-center text-[13px] text-grey-04">
                          {emptySearchLabel(query.trim())}
                        </p>
                      ) : (
                        <ul className="m-0 list-none p-0">
                          {results.map(hit => (
                            <li key={`${hit.space}-${hit.id}`}>
                              <Link
                                href={`/space/${hit.space}/${hit.id}`}
                                onClick={() => setIsOpen(false)}
                                className="flex items-center gap-3 rounded-lg px-3 py-2 transition-colors hover:bg-grey-01"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="truncate text-[13.5px] font-medium text-text">{hit.name}</span>
                                    {hit.typeName && (
                                      <span className="shrink-0 rounded bg-ctaTertiary px-1.5 py-0.5 text-[10px] font-medium text-ctaPrimary">
                                        {hit.typeName}
                                      </span>
                                    )}
                                  </div>
                                  {hit.description && (
                                    <p className="m-0 mt-0.5 truncate text-[12px] text-grey-04">{hit.description}</p>
                                  )}
                                </div>
                                <span className="shrink-0 text-[12px] text-grey-03">→</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              )}

              {(sharePayload || primaryAction) && (
                <div className="flex shrink-0 items-center gap-2">
                  {sharePayload && <SpaceShareButton variant="icon" payload={sharePayload} />}
                  {primaryAction}
                </div>
              )}
            </div>
          </div>

          <nav
            ref={navRef}
            aria-label={navAriaLabel ?? `${title} sections`}
            className="relative mt-5 -mb-px flex [scrollbar-width:none] items-center gap-1 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          >
            {shownTabs.map(tab => {
              const isActive = shownActiveTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => selectTab(tab)}
                  className={cx(
                    'relative inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 text-[13.5px] font-medium whitespace-nowrap transition-colors',
                    isActive
                      ? 'border-text text-text'
                      : 'border-transparent text-grey-04 hover:border-grey-02 hover:text-text'
                  )}
                >
                  <span>{tab.label}</span>
                  {tab.badge && (
                    <span
                      className={cx(
                        'rounded-full px-1.5 py-0.5 text-[10.5px] font-medium',
                        isActive ? 'bg-text text-white' : 'bg-grey-01 text-grey-04'
                      )}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>
      {chat?.open && <SpaceAppChatSection gaiaSpaceId={chat.gaiaSpaceId} />}
    </>
  );
}
