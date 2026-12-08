'use client';

import cx from 'classnames';
import Link from 'next/link';
import * as React from 'react';

import type { GeoSearchResult } from '~/core/io/geodb';
import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import type { TravelHomeTabId, TravelSpaceStatsModel } from '../models';
import { TRAVEL_SPACES } from '../ontology';
import { searchTravelSpaceClient } from '../queries';
import { TravelShareButton } from '../share/travel-share-dialog';

interface TravelHeroSearchProps {
  spaceName: string;
  stats: TravelSpaceStatsModel;
  tripCount: number;
  socialHeader?: React.ReactNode;
  activeTab: TravelHomeTabId;
  onSelectTab: (tab: TravelHomeTabId) => void;
  onCreateTrip: () => void;
}

const HERO_TABS: readonly {
  id: TravelHomeTabId;
  label: string;
  badge?: (s: TravelSpaceStatsModel, tripCount: number) => string | undefined;
}[] = [
  { id: 'discover', label: 'Discover' },
  { id: 'destinations', label: 'Destinations', badge: s => s.destinations.toLocaleString() },
  { id: 'attractions', label: 'Attractions', badge: s => s.attractions.toLocaleString() },
  { id: 'eat-and-stay', label: 'Eat & Stay', badge: s => `${s.flagshipCities} cities` },
  { id: 'map', label: 'Interactive Map' },
  { id: 'transit', label: 'Airports & Airlines' },
  { id: 'trips', label: 'My Trips', badge: (_s, tripCount) => (tripCount > 0 ? String(tripCount) : undefined) },
];

export function TravelHeroSearch({
  spaceName,
  stats,
  tripCount,
  socialHeader,
  activeTab,
  onSelectTab,
  onCreateTrip,
}: TravelHeroSearchProps) {
  const [query, setQuery] = React.useState('');
  const [results, setResults] = React.useState<GeoSearchResult[]>([]);
  const [isSearching, setIsSearching] = React.useState(false);
  const [isOpen, setIsOpen] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsSearching(true);
      searchTravelSpaceClient(trimmed, controller.signal)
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
  }, [query]);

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
    <header className="border-b border-divider bg-white">
      <div className="mx-auto max-w-[1200px] px-6 pt-6 pb-0 mobile:px-4">
        {/* Desktop-first split: Title + subtitle on left, compact pill search on right */}
        <div className="flex items-end justify-between gap-6 lg:flex-col lg:items-stretch lg:gap-4">
          <div className="min-w-0 max-w-[640px]">
            <h1 className="m-0 text-[34px] leading-[1.1] font-semibold tracking-[-0.025em] text-text mobile:text-[28px]">
              {spaceName}
            </h1>
            {socialHeader && <div className="mt-2.5">{socialHeader}</div>}
          </div>

          {/* Right actions: Scoped Travel live search + Create trip CTA */}
          <div className="flex shrink-0 items-center gap-2.5 lg:w-full mobile:flex-col mobile:items-stretch">
            <div ref={containerRef} className="relative w-[320px] shrink-0 lg:flex-1 mobile:w-full">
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
                  placeholder="Search destinations, cities, attractions…"
                  aria-label="Search Travel space"
                  className="w-full bg-transparent text-[13.5px] text-text outline-none placeholder:text-grey-04"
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
                    <p className="m-0 px-3 py-4 text-center text-[13px] text-grey-04">Searching Travel…</p>
                  ) : results.length === 0 ? (
                    <p className="m-0 px-3 py-4 text-center text-[13px] text-grey-04">
                      No places found for &ldquo;{query.trim()}&rdquo;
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

            <div className="flex shrink-0 items-center gap-2">
              <TravelShareButton
                variant="icon"
                payload={{
                  title: spaceName,
                  text: `Explore ${stats.destinations.toLocaleString()} destinations, ${stats.attractions.toLocaleString()} attractions, and curated city hotels & restaurants.`,
                  pathOrUrl: `/space/${TRAVEL_SPACES.ROOT}`,
                }}
              />
              <button
                type="button"
                onClick={onCreateTrip}
                className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-text px-4 text-[13.5px] font-medium text-white shadow-sm transition-colors hover:bg-ctaPrimary mobile:flex-1"
              >
                <span aria-hidden>+</span>
                <span>Create trip</span>
              </button>
            </div>
          </div>
        </div>

        {/* Consumer Tab Navigation */}
        <nav
          aria-label="Travel sections"
          className="mt-5 -mb-px flex items-center gap-1 overflow-x-auto [scrollbar-width:none] pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          {HERO_TABS.map(tab => {
            const isActive = activeTab === tab.id;
            const badgeText = tab.badge?.(stats, tripCount);
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                className={cx(
                  'relative inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-b-2 px-3 text-[13.5px] font-medium whitespace-nowrap transition-colors',
                  isActive
                    ? 'border-text text-text'
                    : 'border-transparent text-grey-04 hover:border-grey-02 hover:text-text'
                )}
              >
                <span>{tab.label}</span>
                {badgeText && (
                  <span
                    className={cx(
                      'rounded-full px-1.5 py-0.5 text-[10.5px] font-medium',
                      isActive ? 'bg-text text-white' : 'bg-grey-01 text-grey-04'
                    )}
                  >
                    {badgeText}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
