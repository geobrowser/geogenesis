'use client';

import cx from 'classnames';
import Link from 'next/link';
import * as React from 'react';

import { TEMPLATE_INTERACTIVE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';
import {
  OverlayIconButton,
  OverlayMapPinIcon,
  SpaceCompactTile,
  SpaceEmptyFilterState,
  SpaceMediaCard,
  SpaceMediaListRow,
  SpaceMediaPhoto,
  SpaceShareButton,
} from '~/core/templates/space-app';

import type { TravelFlagshipCityModel, TravelPlaceCardModel, TravelPlaceKind } from '../models';
import { AddToTripControl } from '../trips/add-to-trip-control';
import { tripItemFromPlaceCard } from '../trips-store';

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

/** Travel-specific adapter over `SpaceMediaCard`. */
export function TravelPlaceCard({
  item,
  onFocusOnMap,
  compact = false,
  className,
}: {
  item: TravelPlaceCardModel;
  onFocusOnMap?: (item: TravelPlaceCardModel) => void;
  compact?: boolean;
  className?: string;
}) {
  const locationLine = [item.neighborhood, item.cityName, item.country].filter(Boolean).join(' · ');
  const entityHref = `/space/${item.spaceId}/${item.id}`;

  const hasTopLeftBadges =
    item.isUnesco ||
    (item.michelinStars != null && item.michelinStars > 0) ||
    (item.starRating != null && item.starRating > 0) ||
    item.kind === 'region';

  const hasFooter =
    Boolean(item.cuisine) ||
    Boolean(item.bestTimeToVisit) ||
    (item.wikipediaPageviews != null && item.wikipediaPageviews > 0);

  return (
    <SpaceMediaCard
      href={entityHref}
      title={item.name}
      eyebrow={locationLine || null}
      description={item.description}
      imageUrl={item.imageUrl}
      fallbackLabel={KIND_LABELS[item.kind]}
      fallbackGradientClassName={KIND_GRADIENTS[item.kind]}
      compact={compact}
      className={className}
      topLeftBadges={
        hasTopLeftBadges ? (
          <>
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
          </>
        ) : undefined
      }
      bottomRightCallout={
        item.priceTier || item.tripDurationDays ? (
          <span className="inline-flex h-5 items-center rounded-full bg-white/92 px-2 text-[10.5px] font-semibold text-text shadow-sm backdrop-blur-sm">
            {item.priceTier ?? `${item.tripDurationDays}d`}
          </span>
        ) : undefined
      }
      topRightActions={
        <>
          <AddToTripControl item={tripItemFromPlaceCard(item)} variant="card" align="right" />
          {item.coordinates && onFocusOnMap && (
            <OverlayIconButton
              icon={<OverlayMapPinIcon />}
              aria-label={`Show ${item.name} on map`}
              title={`Show ${item.name} on map`}
              onClick={event => {
                event.preventDefault();
                event.stopPropagation();
                onFocusOnMap(item);
              }}
            />
          )}
          <SpaceShareButton
            variant="card"
            payload={{
              title: item.name,
              text: [locationLine, item.description].filter(Boolean).join(' · ') || undefined,
              pathOrUrl: entityHref,
            }}
          />
        </>
      }
      footer={
        hasFooter ? (
          <>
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
          </>
        ) : undefined
      }
    />
  );
}

/** Travel-specific adapter over `SpaceMediaListRow`. */
export function TravelPlaceListRow({
  item,
  onFocusOnMap,
}: {
  item: TravelPlaceCardModel;
  onFocusOnMap?: (item: TravelPlaceCardModel) => void;
}) {
  const locationLine = [item.neighborhood, item.cityName, item.country].filter(Boolean).join(' · ');
  const entityHref = `/space/${item.spaceId}/${item.id}`;
  const subtitle = [locationLine, item.cuisine, item.bestTimeToVisit ? `Best ${item.bestTimeToVisit}` : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <SpaceMediaListRow
      href={entityHref}
      title={item.name}
      subtitle={subtitle || null}
      description={item.description}
      imageUrl={item.imageUrl}
      fallbackLabel={KIND_LABELS[item.kind]}
      fallbackGradientClassName={KIND_GRADIENTS[item.kind]}
      inlineBadges={
        <>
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
        </>
      }
      actions={
        <>
          <AddToTripControl item={tripItemFromPlaceCard(item)} variant="row" align="right" />
          <SpaceShareButton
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
        </>
      }
    />
  );
}

/** Compact full-bleed city tile backed by `SpaceCompactTile`. */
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
  return (
    <SpaceCompactTile
      title={city.name}
      subtitle={city.country}
      imageUrl={city.imageUrl || null}
      eager={eager}
      className={className}
      onClick={() => onExploreCity(city)}
    />
  );
}

/** Horizontal editorial feature card for curated Travel Regions. */
export function TravelRegionCard({ item, className }: { item: TravelPlaceCardModel; className?: string }) {
  const entityHref = `/space/${item.spaceId}/${item.id}`;
  return (
    <Link
      href={entityHref}
      className={cx(TEMPLATE_INTERACTIVE_CARD_SURFACE, 'group flex h-[126px] items-stretch overflow-hidden', className)}
    >
      <div className="relative w-[112px] shrink-0 overflow-hidden bg-grey-01">
        <SpaceMediaPhoto
          src={item.imageUrl}
          alt={item.name}
          fallbackLabel="Region"
          fallbackGradientClassName={KIND_GRADIENTS.region}
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1 p-3">
        <div>
          <div className="flex items-center gap-1.5">
            {item.country && <span className="text-[11px] font-semibold text-purple">{item.country}</span>}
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

export { SpaceEmptyFilterState as TravelEmptyFilterState };
