'use client';

import cx from 'classnames';
import Link from 'next/link';
import * as React from 'react';

import {
  TEMPLATE_CARD_SURFACE,
  TEMPLATE_INTERACTIVE_CARD_SURFACE,
} from '~/core/templates/primitives/template-shell';

import type { TravelFlagshipCityModel, TravelPlaceCardModel, TravelPlaceKind } from '../models';
import { TravelShareButton } from '../share/travel-share-dialog';
import { AddToTripControl } from '../trips/add-to-trip-control';
import { tripItemFromPlaceCard } from '../trips-store';
import { CardLiquidGlassButton, CardMapPinIcon } from './travel-glass-icons';

const KIND_LABELS: Record<TravelPlaceKind, string> = {
  destination: 'Destination',
  region: 'Region',
  attraction: 'Attraction',
  restaurant: 'Restaurant',
  hotel: 'Hotel',
  cafe: 'Cafe',
  bar: 'Bar',
};

const KIND_GRADIENTS: Record<TravelPlaceKind, string> = {
  destination: 'from-[#e5edfd] via-[#eef3ff] to-[#e2e8fa]',
  region: 'from-[#ece7fe] via-[#f2efff] to-[#e6ecff]',
  attraction: 'from-[#e7f1fe] via-[#f0f4fd] to-[#e9e7fb]',
  restaurant: 'from-[#fdf1e4] via-[#fcf5ec] to-[#f6ece4]',
  hotel: 'from-[#e8f0f8] via-[#eff4f9] to-[#ebeef7]',
  cafe: 'from-[#f7efe7] via-[#faf4ee] to-[#f1e9e1]',
  bar: 'from-[#ede8fa] via-[#f2eefb] to-[#e9e8f6]',
};

function formatCompactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(value);
}

function TravelPhoto({
  src,
  alt,
  kind,
  eager = false,
  className,
}: {
  src: string | null;
  alt: string;
  kind: TravelPlaceKind;
  eager?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);

  if (!src || failed) {
    return (
      <div
        className={cx(
          'flex h-full w-full flex-col items-center justify-center bg-gradient-to-br p-4 text-center',
          KIND_GRADIENTS[kind],
          className
        )}
      >
        <span className="text-[24px] font-semibold tracking-tight text-text/20">{alt.slice(0, 2).toUpperCase()}</span>
        <span className="mt-1 text-[10.5px] font-medium tracking-wider text-grey-04/75 uppercase">
          {KIND_LABELS[kind]}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cx('h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]', className)}
    />
  );
}

/**
 * Editorial photo card for Destinations, Attractions, Restaurants, Hotels, Cafes, and Bars.
 * Compact proportions designed for both horizontal scroll-snap galleries and 4-column desktop grids.
 */
export function TravelPlaceCard({
  item,
  onFocusOnMap,
  compact = false,
  className,
}: {
  item: TravelPlaceCardModel;
  onFocusOnMap?: (item: TravelPlaceCardModel) => void;
  /** Compact proportion tuned for 2-row horizontal galleries so both rows fit comfortably on one screen. */
  compact?: boolean;
  className?: string;
}) {
  const locationLine = [item.neighborhood, item.cityName, item.country].filter(Boolean).join(' · ');
  const entityHref = `/space/${item.spaceId}/${item.id}`;

  return (
    <article className={cx(TEMPLATE_INTERACTIVE_CARD_SURFACE, 'group relative flex flex-col', className)}>
      <div className="relative">
        <div
          className={cx(
            'relative w-full overflow-hidden rounded-t-xl bg-grey-01',
            compact ? 'aspect-[16/9]' : 'aspect-[16/10]'
          )}
        >
          <Link href={entityHref} className="block h-full w-full">
            <TravelPhoto src={item.imageUrl} alt={item.name} kind={item.kind} />
          </Link>

          {/* Top-left floating badges */}
          <div className="pointer-events-none absolute top-2 left-2 flex flex-wrap gap-1">
            {item.isUnesco && (
              <span className="inline-flex h-5 items-center rounded-full bg-text/85 px-2 text-[10.5px] font-medium text-white backdrop-blur-sm">
                UNESCO
              </span>
            )}
            {item.michelinStars != null && item.michelinStars > 0 && (
              <span className="inline-flex h-5 items-center rounded-full bg-text/85 px-2 text-[10.5px] font-medium text-white backdrop-blur-sm">
                {'★'.repeat(Math.min(3, item.michelinStars))} Michelin
              </span>
            )}
            {item.starRating != null && item.starRating > 0 && (
              <span className="inline-flex h-5 items-center rounded-full bg-white/92 px-2 text-[10.5px] font-semibold text-text shadow-sm backdrop-blur-sm">
                {item.starRating}★
              </span>
            )}
            {item.kind === 'region' && (
              <span className="inline-flex h-5 items-center rounded-full bg-purple/90 px-2 text-[10.5px] font-medium text-white backdrop-blur-sm">
                Region
              </span>
            )}
          </div>

          {/* Bottom-right price or duration callout */}
          {(item.priceTier || item.tripDurationDays) && (
            <div className="pointer-events-none absolute right-2 bottom-2">
              <span className="inline-flex h-5 items-center rounded-full bg-white/92 px-2 text-[10.5px] font-semibold text-text shadow-sm backdrop-blur-sm">
                {item.priceTier ?? `${item.tripDurationDays}d`}
              </span>
            </div>
          )}
        </div>

        {/* Top-right floating Liquid Clear icons (0kzh/glisse) positioned outside overflow-hidden so Trip popover never clips */}
        <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
          <AddToTripControl item={tripItemFromPlaceCard(item)} variant="card" align="right" />
          {item.coordinates && onFocusOnMap && (
            <CardLiquidGlassButton
              icon={<CardMapPinIcon />}
              aria-label={`Show ${item.name} on map`}
              title={`Show ${item.name} on map`}
              onClick={event => {
                event.preventDefault();
                event.stopPropagation();
                onFocusOnMap(item);
              }}
            />
          )}
          <TravelShareButton
            variant="card"
            payload={{
              title: item.name,
              text: [locationLine, item.description].filter(Boolean).join(' · ') || undefined,
              pathOrUrl: entityHref,
            }}
          />
        </div>
      </div>

      <div className={cx('flex flex-1 flex-col', compact ? 'gap-1 p-3' : 'gap-1.5 p-3.5')}>
        <div className="min-w-0">
          {locationLine && (
            <p className="m-0 truncate text-[11px] font-medium tracking-[0.01em] text-grey-04">{locationLine}</p>
          )}
          <Link
            href={entityHref}
            className={cx(
              'mt-0.5 block truncate leading-snug font-semibold text-text transition-colors group-hover:text-ctaPrimary',
              compact ? 'text-[14px]' : 'text-[15px]'
            )}
          >
            {item.name}
          </Link>
        </div>

        {item.description && (
          <p
            className={cx(
              'm-0 text-[12px] leading-snug text-grey-04',
              compact ? 'line-clamp-1' : 'line-clamp-2'
            )}
          >
            {item.description}
          </p>
        )}

        <div className={cx('mt-auto flex flex-wrap items-center gap-1.5', compact ? 'pt-1' : 'pt-1.5')}>
          {item.cuisine && (
            <span className="inline-flex h-5 items-center rounded-md border border-divider bg-grey-01 px-2 text-[10.5px] font-medium text-grey-04">
              {item.cuisine}
            </span>
          )}
          {item.bestTimeToVisit && (
            <span className="inline-flex h-5 items-center truncate rounded-md bg-ctaTertiary px-2 text-[10.5px] font-medium text-ctaPrimary">
              {item.bestTimeToVisit}
            </span>
          )}
          {!item.cuisine && !item.bestTimeToVisit && item.wikipediaPageviews != null && item.wikipediaPageviews > 0 && (
            <span className="text-[10.5px] font-medium text-grey-03">
              {formatCompactCount(item.wikipediaPageviews)} annual readers
            </span>
          )}
        </div>
      </div>
    </article>
  );
}

/**
 * Compact horizontal editorial row for List view and the Discover Dining & Stays split.
 */
export function TravelPlaceListRow({
  item,
  onFocusOnMap,
}: {
  item: TravelPlaceCardModel;
  onFocusOnMap?: (item: TravelPlaceCardModel) => void;
}) {
  const locationLine = [item.neighborhood, item.cityName, item.country].filter(Boolean).join(' · ');
  const entityHref = `/space/${item.spaceId}/${item.id}`;

  return (
    <article className={cx(TEMPLATE_INTERACTIVE_CARD_SURFACE, 'group flex items-center gap-3.5 p-3')}>
      <Link href={entityHref} className="relative h-[64px] w-[88px] shrink-0 overflow-hidden rounded-lg bg-grey-01">
        <TravelPhoto src={item.imageUrl} alt={item.name} kind={item.kind} />
      </Link>

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            href={entityHref}
            className="truncate text-[14.5px] font-semibold text-text transition-colors group-hover:text-ctaPrimary"
          >
            {item.name}
          </Link>
          {item.isUnesco && (
            <span className="rounded-full bg-text px-1.5 py-0.5 text-[10px] font-semibold text-white">UNESCO</span>
          )}
          {item.michelinStars != null && item.michelinStars > 0 && (
            <span className="rounded-full bg-purple-tint px-1.5 py-0.5 text-[10.5px] font-semibold text-purple">
              {'★'.repeat(Math.min(3, item.michelinStars))}
            </span>
          )}
          {item.priceTier && (
            <span className="rounded bg-grey-01 px-1.5 py-0.5 text-[10.5px] font-semibold text-grey-05">
              {item.priceTier}
            </span>
          )}
        </div>

        <p className="m-0 mt-0.5 truncate text-[12px] font-medium text-grey-04">
          {[locationLine, item.cuisine, item.bestTimeToVisit ? `Best ${item.bestTimeToVisit}` : null]
            .filter(Boolean)
            .join(' · ')}
        </p>

        {item.description && (
          <p className="m-0 mt-0.5 line-clamp-1 text-[12.5px] text-grey-04">{item.description}</p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <AddToTripControl item={tripItemFromPlaceCard(item)} variant="row" align="right" />
        <TravelShareButton
          variant="row"
          payload={{
            title: item.name,
            text: [locationLine, item.description].filter(Boolean).join(' · ') || undefined,
            pathOrUrl: entityHref,
          }}
        />
        {item.coordinates && onFocusOnMap && (
          <button
            type="button"
            onClick={() => onFocusOnMap(item)}
            className="inline-flex h-7 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-2.5 text-[11.5px] font-medium text-text transition-colors hover:border-text"
          >
            Map
          </button>
        )}
        <Link
          href={entityHref}
          className="inline-flex h-7 items-center rounded-full bg-grey-01 px-2.5 text-[11.5px] font-medium text-text transition-colors hover:bg-text hover:text-white"
        >
          View
        </Link>
      </div>
    </article>
  );
}

/**
 * Compact image-forward city tile: full-bleed photography with crisp overlaid city & country text
 * using soft text shadow for visual contrast against the editorial card galleries below.
 */
export function FlagshipCityCard({
  city,
  onExploreCity,
  eager = false,
  className,
}: {
  city: TravelFlagshipCityModel;
  onExploreCity: (city: TravelFlagshipCityModel) => void;
  eager?: boolean;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = React.useState(false);

  return (
    <button
      type="button"
      onClick={() => onExploreCity(city)}
      className={cx(
        'group relative flex h-[112px] w-full cursor-pointer flex-col justify-end overflow-hidden rounded-xl border border-black/[0.06] p-3.5 text-left shadow-sm transition-all duration-200 hover:-translate-y-[1.5px] hover:shadow-lg',
        className
      )}
    >
      {!imgFailed ? (
        <img
          src={city.imageUrl}
          alt={city.name}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.06]"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-[#2b3d63] to-[#1e2638]" />
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-black/65 via-black/15 to-transparent transition-opacity duration-200 group-hover:from-black/75" />

      <div className="relative z-10 flex flex-col">
        <span className="text-[10.5px] font-medium tracking-wider text-white/90 uppercase [text-shadow:0_1px_6px_rgba(0,0,0,0.75)]">
          {city.country}
        </span>
        <h3 className="m-0 text-[18px] leading-tight font-semibold text-white [text-shadow:0_2px_10px_rgba(0,0,0,0.75)]">
          {city.name}
        </h3>
      </div>
    </button>
  );
}

/**
 * Horizontal editorial feature card for curated Travel Regions (Amalfi Coast, Provence, etc.).
 */
export function TravelRegionCard({ item, className }: { item: TravelPlaceCardModel; className?: string }) {
  const entityHref = `/space/${item.spaceId}/${item.id}`;
  return (
    <Link
      href={entityHref}
      className={cx(TEMPLATE_INTERACTIVE_CARD_SURFACE, 'group flex h-[126px] items-stretch overflow-hidden', className)}
    >
      <div className="relative w-[112px] shrink-0 overflow-hidden bg-grey-01">
        <TravelPhoto src={item.imageUrl} alt={item.name} kind="region" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 p-3">
        <div>
          <div className="flex items-center gap-1.5">
            {item.country && (
              <span className="text-[10.5px] font-semibold tracking-wide text-purple uppercase">{item.country}</span>
            )}
            {item.tripDurationDays && (
              <span className="text-[11px] font-medium text-grey-04">· {item.tripDurationDays} days</span>
            )}
          </div>
          <h4 className="m-0 mt-0.5 truncate text-[14.5px] font-semibold text-text transition-colors group-hover:text-ctaPrimary">
            {item.name}
          </h4>
          {item.description && (
            <p className="m-0 mt-0.5 line-clamp-2 text-[12px] leading-snug text-grey-04">{item.description}</p>
          )}
        </div>
        {item.bestTimeToVisit && (
          <span className="truncate text-[11px] font-medium text-grey-04">Best: {item.bestTimeToVisit}</span>
        )}
      </div>
    </Link>
  );
}

/** Quiet editorial card container for empty filter states. */
export function TravelEmptyFilterState({
  title,
  message,
  onReset,
}: {
  title: string;
  message: string;
  onReset?: () => void;
}) {
  return (
    <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col items-center justify-center gap-2 px-6 py-12 text-center')}>
      <p className="m-0 text-[15px] font-semibold text-text">{title}</p>
      <p className="m-0 max-w-[420px] text-[13.5px] text-grey-04">{message}</p>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          className="mt-2 inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text transition-colors hover:border-text"
        >
          Clear filters
        </button>
      )}
    </div>
  );
}
