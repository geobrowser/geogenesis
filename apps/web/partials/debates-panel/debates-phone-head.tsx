'use client';

import * as React from 'react';

import cx from 'classnames';

import { BROWSER_LINKS } from './browser-links';
import { BrandMark, SearchIcon } from './panel-icons';
import { useHubEntries } from './use-hub-entry';

const PILL_CLASS =
  'relative flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-[#cfd5de] bg-white px-3 text-[14px] leading-5 font-semibold tracking-[-0.01em] whitespace-nowrap text-[#050608] transition-[background-color,scale] duration-150 active:scale-[0.97] active:bg-[#f3f4f6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text motion-reduce:transition-none max-[379px]:px-2.5 max-[379px]:text-[13px]';

/**
 * Explore's first row below 900px, after the browser app's phone header: the mark, search, Lobbies
 * and Find a debate, with `DebatesAccount` over its right end. It scrolls away; the sticky tabs row
 * under it stays.
 */
export function DebatesPhoneHead({ onSearch }: { onSearch: () => void }) {
  const { isOpen, findADebate, lobbies } = useHubEntries();
  return (
    <div
      data-debates-phone-head
      className="flex h-14 shrink-0 items-center gap-1.5 bg-white pl-3 font-redesign debates-wide:hidden"
    >
      <a
        href={BROWSER_LINKS.explore}
        aria-label="Geo"
        data-geo-analytics-label="Geo logo"
        data-geo-analytics-intent="navigate_explore"
        className="-mx-1 grid h-11 shrink-0 place-items-center px-1 text-[#050608]"
      >
        <BrandMark />
      </a>
      <button
        type="button"
        aria-label="Search"
        onClick={onSearch}
        data-geo-analytics-label="Phone head Search"
        data-geo-analytics-intent="open_search"
        className={cx(PILL_CLASS, 'w-9 justify-center px-0!')}
      >
        <SearchIcon size={18} />
      </button>
      <button
        type="button"
        data-debates-hub-opener
        aria-label={lobbies.label}
        aria-expanded={isOpen}
        onClick={lobbies.onPress}
        data-geo-analytics-label="Phone head Lobbies"
        data-geo-analytics-intent="toggle_debates_hub"
        className={PILL_CLASS}
      >
        Lobbies
        {lobbies.liveLabel ? <LiveDot /> : null}
      </button>
      <button
        type="button"
        data-debates-hub-opener
        aria-label={findADebate.label}
        aria-expanded={isOpen}
        onClick={findADebate.onPress}
        data-geo-analytics-label="Phone head Find a debate"
        data-geo-analytics-intent="toggle_debates_hub"
        className={PILL_CLASS}
      >
        <span>
          <span className="max-[379px]:hidden">Find a debate</span>
          <span className="hidden max-[379px]:inline">Debate</span>
        </span>
        {findADebate.count > 0 ? <CountBadge count={findADebate.count} /> : null}
      </button>
    </div>
  );
}

export function LiveDot() {
  return (
    <span
      data-live-lobby-dot
      className="absolute -top-0.5 -right-0.5 size-2.5 animate-pulse-strong rounded-full border-2 border-white bg-green motion-reduce:animate-none"
    />
  );
}

export function CountBadge({ count }: { count: number }) {
  return (
    <span className="absolute -top-1 -right-1 h-4 min-w-4 rounded-full bg-[#111827] px-1 text-center text-[11px] leading-4 font-semibold text-white">
      {count}
    </span>
  );
}
