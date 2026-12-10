'use client';

import * as React from 'react';

import cx from 'classnames';

import { EXPLORE_SORT_LABELS, EXPLORE_TIME_OPTIONS } from '~/core/explore/explore-feed-labels';
import type { ExplorePageSort } from '~/core/explore/explore-feed-params';
import type { ExploreFormat } from '~/core/explore/explore-format';
import type { ExploreTime } from '~/core/explore/fetch-explore-feed';

import { Menu } from '~/design-system/menu';

/** Prototype glyph paths (app.js `paths`), 24×24, stroked. */
const GLYPHS = {
  check: <path d="m4 12 5 5L20 6" />,
  heart: (
    <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z" />
  ),
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  descending: <path d="M6 4v16m-4-4 4 4 4-4m3-8h8m-8 4h6m-6 4h4" />,
  vote: (
    <>
      <rect x="7" y="3" width="13.5" height="17" rx="2.2" />
      <path d="M4.5 7H4a1.5 1.5 0 0 0-1.5 1.5v10A1.5 1.5 0 0 0 4 20h3m3-8 2.2 2.3L17 9" />
    </>
  ),
  formats: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.8" />
      <rect x="14" y="3" width="7" height="7" rx="1.8" />
      <rect x="3" y="14" width="7" height="7" rx="1.8" />
      <rect x="14" y="14" width="7" height="7" rx="1.8" />
    </>
  ),
  debate: <path d="M3 9h5l11-5v16L8 15H3zm5 6 1 5H6l-1-5" />,
  clip: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="4" />
      <path d="m10 9 5 3-5 3z" />
    </>
  ),
  claim: (
    <path d="M20.5 12c0 4.5-3.7 7.5-8.5 7.5-1.2 0-2.5-.2-3.6-.6L4 20l1-3.8A7 7 0 0 1 3.5 12c0-4.5 3.7-7.5 8.5-7.5s8.5 3 8.5 7.5z" />
  ),
  topic: (
    <>
      <path d="m5 8-.5 10a2 2 0 0 0 2 2h11" />
      <rect x="8" y="3.5" width="12" height="13" rx="2.5" />
    </>
  ),
} as const;

type GlyphKey = keyof typeof GLYPHS;

function Glyph({ name }: { name: GlyphKey | null }) {
  if (name === null) return <span aria-hidden className="size-[18px] shrink-0" />;
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-[18px] shrink-0"
    >
      {GLYPHS[name]}
    </svg>
  );
}

/** Decision A6: For you / Best / New / Top; the prototype's A–Z is dropped. Labels: `EXPLORE_SORT_LABELS`. */
const SORT_GLYPHS: Record<ExplorePageSort, GlyphKey> = {
  'for-you': 'heart',
  best: 'menu',
  new: 'descending',
  top: 'vote',
};

/**
 * Prototype `feedOptions.filters`, word for word, less Clips: until its own feed (#3298) lands it
 * would show exactly Full debates. A link that names it still opens, on Full debates.
 */
export const EXPLORE_FORMAT_OPTIONS: { value: ExploreFormat; label: string; glyph: GlyphKey }[] = [
  { value: 'all', label: 'All formats', glyph: 'formats' },
  { value: 'debates', label: 'Full debates', glyph: 'debate' },
  { value: 'claims', label: 'Claims', glyph: 'claim' },
  { value: 'topics', label: 'Topics', glyph: 'topic' },
];

type Option = { value: string; label: string; glyph: GlyphKey | null; checked: boolean; onSelect: () => void };

function menuItems(root: HTMLElement | null): HTMLElement[] {
  return root ? [...root.querySelectorAll<HTMLElement>('[role="menuitemradio"]')] : [];
}

/**
 * One round icon trigger and its menu (prototype `.feed-options` / `.feed-menu`). Radix's popover
 * closes it on Escape and on a press outside; this adds the menu keys: arrows, Home, End and
 * type-ahead, ArrowDown / ArrowUp on the trigger to open on the first / last item, and focus on the
 * checked item when it opens.
 */
function FeedOptionsMenu({
  label,
  iconSrc,
  analyticsLabel,
  groups,
  open,
  onOpenChange,
}: {
  label: string;
  iconSrc: string;
  analyticsLabel: string;
  groups: { label?: string; options: Option[] }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const menuRef = React.useRef<HTMLDivElement>(null);
  const focusOnOpen = React.useRef<'checked' | 'first' | 'last'>('checked');

  React.useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const items = menuItems(menuRef.current);
      const target =
        focusOnOpen.current === 'first'
          ? items[0]
          : focusOnOpen.current === 'last'
            ? items.at(-1)
            : (items.find(item => item.getAttribute('aria-checked') === 'true') ?? items[0]);
      target?.focus({ preventScroll: true });
      focusOnOpen.current = 'checked';
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    if (open) {
      // Already open (focus went back to the trigger): the open effect won't run again, so move now.
      const items = menuItems(menuRef.current);
      (event.key === 'ArrowDown' ? items[0] : items.at(-1))?.focus();
      return;
    }
    focusOnOpen.current = event.key === 'ArrowDown' ? 'first' : 'last';
    onOpenChange(true);
  };

  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      onOpenChange(false);
      return;
    }
    const items = menuItems(menuRef.current);
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    switch (event.key) {
      case 'ArrowDown':
        next = items[(index + 1) % items.length];
        break;
      case 'ArrowUp':
        next = items[(index + items.length - 1) % items.length];
        break;
      case 'Home':
        next = items[0];
        break;
      case 'End':
        next = items.at(-1);
        break;
      default: {
        if (event.key.length !== 1 || !event.key.trim() || event.ctrlKey || event.metaKey || event.altKey) return;
        const key = event.key.toLowerCase();
        next = [...items.slice(index + 1), ...items.slice(0, index + 1)].find(item =>
          item.textContent?.trim().toLowerCase().startsWith(key)
        );
      }
    }
    if (next) {
      event.preventDefault();
      next.focus();
    }
  };

  // The list scrolls inside whatever room Radix measures under the trigger (less its 8px collision
  // padding and the 1px borders), so it fits on a short phone whichever head row the trigger sits in.
  return (
    <Menu
      asChild
      open={open}
      onOpenChange={onOpenChange}
      align="end"
      sideOffset={8}
      className="w-[min(248px,calc(100vw-74px))]! max-w-none! rounded-[19px]! border-[#e3e3e3]! shadow-[0_3px_8px_#00000006,0_10px_28px_#0000000c]!"
      viewportClassName="max-h-[min(480px,calc(var(--radix-popover-content-available-height,75vh)-2px))] overflow-y-auto overscroll-contain bg-white p-1.5"
      trigger={
        <button
          type="button"
          aria-label={label}
          title={label}
          aria-haspopup="menu"
          aria-expanded={open}
          onKeyDown={onTriggerKeyDown}
          data-geo-analytics-label={analyticsLabel}
          data-geo-analytics-intent="open_menu"
          className="pointer-events-auto grid size-9 place-items-center rounded-full transition-shadow hover:shadow-[0_1px_5px_#0002] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text aria-expanded:shadow-[0_0_0_1px_#cfcfcf] mobile:size-11 no-hover:size-11"
        >
          <img src={iconSrc} alt="" width={36} height={36} className="size-9 mobile:size-[34px] no-hover:size-[34px]" />
        </button>
      }
    >
      <div ref={menuRef} role="menu" aria-label={label} onKeyDown={onMenuKeyDown}>
        {groups.map((group, groupIndex) => (
          <div
            key={group.label ?? groupIndex}
            role="group"
            aria-label={group.label}
            className={cx(groupIndex > 0 && 'mt-1.5 border-t border-[#ececec] pt-1.5')}
          >
            {group.options.map(option => (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={option.checked}
                tabIndex={-1}
                onClick={option.onSelect}
                data-geo-analytics-label={`${analyticsLabel} ${option.label}`}
                className={cx(
                  'flex min-h-12 w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2 text-left text-[18px] tracking-[-0.35px] text-[#151515] focus-visible:bg-[#f4f4f4] focus-visible:outline-1 focus-visible:outline-offset-[-1px] focus-visible:outline-[#a6a6a6] active:bg-[#ebebeb] [@media(hover:hover)]:hover:bg-[#f4f4f4]',
                  option.checked ? 'font-medium' : 'font-normal'
                )}
              >
                <span>{option.label}</span>
                <span className={option.checked ? 'text-[#151515]' : 'text-[#494949]'}>
                  <Glyph name={option.checked ? 'check' : option.glyph} />
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </Menu>
  );
}

type Props = {
  sort: ExplorePageSort;
  sortOptions: readonly ExplorePageSort[];
  /** Top's range; shown, and applied, under Top only. */
  time: ExploreTime;
  format: ExploreFormat;
  onSortChange: (sort: ExplorePageSort) => void;
  onTimeChange: (time: ExploreTime) => void;
  onFormatChange: (format: ExploreFormat) => void;
};

/** GEO-3966. The top bar's sort and filter icons, each with its menu. */
export function ExploreFeedOptions({
  sort,
  sortOptions,
  time,
  format,
  onSortChange,
  onTimeChange,
  onFormatChange,
}: Props) {
  const [openMenu, setOpenMenu] = React.useState<'sort' | 'filters' | null>(null);
  const setOpen = (menu: 'sort' | 'filters') => (open: boolean) =>
    setOpenMenu(current => (open ? menu : current === menu ? null : current));

  const sortGroups: { label?: string; options: Option[] }[] = [
    {
      options: sortOptions.map(option => ({
        value: option,
        label: EXPLORE_SORT_LABELS[option],
        glyph: SORT_GLYPHS[option],
        checked: option === sort,
        onSelect: () => {
          onSortChange(option);
          // Top stays open on its range, which appears under it.
          if (option !== 'top') setOpenMenu(null);
        },
      })),
    },
  ];
  if (sort === 'top') {
    sortGroups.push({
      label: 'Time range',
      options: EXPLORE_TIME_OPTIONS.map(option => ({
        value: option.value,
        label: option.label,
        glyph: null,
        checked: option.value === time,
        onSelect: () => {
          onTimeChange(option.value);
          setOpenMenu(null);
        },
      })),
    });
  }

  const formatGroups = [
    {
      options: EXPLORE_FORMAT_OPTIONS.map(option => ({
        value: option.value,
        label: option.label,
        glyph: option.glyph,
        checked: option.value === (format === 'clips' ? 'debates' : format),
        onSelect: () => {
          onFormatChange(option.value);
          setOpenMenu(null);
        },
      })),
    },
  ];

  return (
    <div className="flex items-center gap-3 mobile:gap-0 lg:min-[640px]:gap-2">
      <FeedOptionsMenu
        label="Sort debates"
        iconSrc="/images/explore/sort.svg"
        analyticsLabel="Explore sort"
        groups={sortGroups}
        open={openMenu === 'sort'}
        onOpenChange={setOpen('sort')}
      />
      <FeedOptionsMenu
        label="Filter debates"
        iconSrc="/images/explore/filters.svg"
        analyticsLabel="Explore format"
        groups={formatGroups}
        open={openMenu === 'filters'}
        onOpenChange={setOpen('filters')}
      />
    </div>
  );
}
