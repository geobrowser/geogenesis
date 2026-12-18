'use client';

import * as React from 'react';

import cx from 'classnames';
import dynamic from 'next/dynamic';
import Link from 'next/link';

import type { GeoPoint } from '~/core/io/geodb';
import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';
import {
  EntityDetailBreadcrumbs,
  EntityFactCard,
  EntityProvenanceBar,
  SpaceHorizontalGallery,
  SpaceLoadError,
  SpaceShareButton,
  TOUCH_HIT_AREA,
} from '~/core/templates/space-app';

import type { TravelEntityDetailModel, TravelEntityFactItem } from '../entity-models';
import { TravelPlaceCard } from '../home/travel-cards';
import { TRAVEL_SPACES } from '../ontology';
import { trackTravelMapOpened, useTravelPlaceOpened } from '../travel-analytics';
import { tripItemFromEntityDetail } from '../trips-store';
import { AddToTripControl } from '../trips/add-to-trip-control';

const GeoMapCanvas = dynamic(() => import('~/core/templates/primitives/geo-map-canvas').then(mod => mod.GeoMapCanvas), {
  ssr: false,
  loading: () => (
    <div className="flex h-[320px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-black/[0.06] bg-gradient-to-br from-[#f3f6fc] via-[#eef3fb] to-[#e7eef9]">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-ctaPrimary/25 border-t-ctaPrimary" />
      <span className="text-[12.5px] font-medium text-grey-04">Loading 3D Map…</span>
    </div>
  ),
});

export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return value.toLocaleString();
}

/** Breadcrumb strip returning cleanly to Travel Home or the enclosing City/Subspace. */
export function TravelDetailBreadcrumb({ model }: { model: TravelEntityDetailModel }) {
  useTravelPlaceOpened(model);
  const crumbs = [
    { label: '← Travel', href: `/space/${TRAVEL_SPACES.ROOT}` },
    ...(model.cityContext
      ? [{ label: model.cityContext.name, href: `/space/${TRAVEL_SPACES.ROOT}?tab=attractions` }]
      : model.country?.name
        ? [{ label: model.country.name }]
        : []),
    { label: model.name },
  ];

  return (
    <EntityDetailBreadcrumbs
      crumbs={crumbs}
      trailing={
        <Link
          href={`/space/${TRAVEL_SPACES.ROOT}?tab=trips`}
          className={cx(
            'relative inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-grey-02 bg-white px-3 text-[12px] font-medium text-text transition-colors hover:border-text',
            TOUCH_HIT_AREA
          )}
        >
          <span>My Trips</span>
          <span aria-hidden>→</span>
        </Link>
      }
    />
  );
}

/** Editorial split hero: photographic showcase + Name Case eyebrow, badges, summary, and actions. */
export function TravelDetailHero({
  model,
  eyebrow,
  badges,
  primaryAction,
  highlights,
}: {
  model: TravelEntityDetailModel;
  eyebrow: string;
  badges?: React.ReactNode;
  primaryAction?: React.ReactNode;
  highlights?: readonly TravelEntityFactItem[];
}) {
  const [imgFailed, setImgFailed] = React.useState(false);
  const hasPhoto = Boolean(model.imageUrl && !imgFailed);

  return (
    <section className={cx(TEMPLATE_CARD_SURFACE)}>
      <div className={cx('grid gap-0', hasPhoto ? 'grid-cols-12 lg:grid-cols-1' : 'grid-cols-1')}>
        {hasPhoto && (
          <div className="relative col-span-7 max-h-[440px] min-h-[320px] w-full overflow-hidden rounded-l-xl bg-grey-01 lg:col-span-1 lg:aspect-[16/9] lg:min-h-[240px] lg:rounded-t-xl lg:rounded-bl-none">
            <img
              src={model.imageUrl!}
              alt={model.name}
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover"
            />
            {model.isUnesco && (
              <span className="absolute top-3.5 left-3.5 inline-flex h-7 items-center rounded-full bg-text/85 px-3 text-[11.5px] font-medium text-white backdrop-blur-sm">
                UNESCO World Heritage
              </span>
            )}
          </div>
        )}

        <div
          className={cx(
            'flex flex-col justify-between gap-5 p-6 mobile:p-4',
            hasPhoto ? 'col-span-5 lg:col-span-1' : 'col-span-1'
          )}
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] font-semibold text-ctaPrimary">{eyebrow}</span>
              {badges}
            </div>

            <h1 className="m-0 text-[30px] leading-[1.12] font-semibold tracking-[-0.02em] text-text mobile:text-[24px]">
              {model.name}
            </h1>

            {model.description && <p className="m-0 text-[14.5px] leading-relaxed text-grey-04">{model.description}</p>}
          </div>

          {highlights && highlights.length > 0 && (
            <dl className="m-0 grid grid-cols-2 gap-3 border-t border-divider pt-4">
              {highlights.slice(0, 4).map(item => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-[11.5px] font-medium text-grey-04">{item.label}</dt>
                  <dd className="m-0 mt-0.5 truncate text-[13.5px] font-medium text-text">
                    {item.href ? (
                      <Link href={item.href} className="text-ctaPrimary hover:underline">
                        {item.value}
                      </Link>
                    ) : (
                      item.value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <AddToTripControl item={tripItemFromEntityDetail(model)} variant="hero" align="left" />
            <SpaceShareButton
              variant="hero"
              payload={{
                title: model.name,
                text:
                  [model.cityContext?.name, model.country?.name, model.description].filter(Boolean).join(' · ') ||
                  undefined,
                pathOrUrl: `/space/${model.spaceId}/${model.id}`,
              }}
            />
            {primaryAction}
            {model.wikipediaUrl && (
              <a
                href={model.wikipediaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text transition-colors hover:border-text"
              >
                <span>Wikipedia</span>
                <span aria-hidden>↗</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

export { EntityFactCard as TravelFactCard };

/** Interactive 3D/2D map card centered on the entity's coordinates. */
export function TravelLocationMapCard({
  id,
  name,
  subtitle,
  coordinates,
  category,
}: {
  id: string;
  name: string;
  subtitle?: string;
  coordinates: GeoPoint | null;
  category?: string;
}) {
  if (!coordinates) return null;

  const pad = 0.08;
  const initialBounds = {
    lonMin: Math.max(-180, coordinates.lon - pad),
    latMin: Math.max(-85, coordinates.lat - pad),
    lonMax: Math.min(180, coordinates.lon + pad),
    latMax: Math.min(85, coordinates.lat + pad),
  };

  const osmUrl = `https://www.openstreetmap.org/?mlat=${coordinates.lat}&mlon=${coordinates.lon}#map=14/${coordinates.lat}/${coordinates.lon}`;

  return (
    <section className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3 p-4')}>
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="m-0 text-[16px] font-semibold text-text">Location &amp; 3D Map</h2>
          <p className="m-0 mt-0.5 font-mono text-[11.5px] text-grey-04">
            {coordinates.lat.toFixed(4)}°, {coordinates.lon.toFixed(4)}°
          </p>
        </div>
        <a
          href={osmUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-7 items-center gap-1 rounded-full border border-grey-02 bg-white px-3 text-[12px] font-medium text-text transition-colors hover:border-text"
        >
          <span>OpenStreetMap</span>
          <span aria-hidden>↗</span>
        </a>
      </div>

      <GeoMapCanvas
        pins={[{ id, name, lat: coordinates.lat, lon: coordinates.lon, subtitle, category }]}
        initialViewMode="3d"
        initialBounds={initialBounds}
        heightClassName="h-[300px]"
        ariaLabel={`Map showing location of ${name}`}
        onActivate={() => trackTravelMapOpened('place_page')}
      />
    </section>
  );
}

/** Source provenance + entity types strip powered by shared `EntityProvenanceBar`. */
export function TravelProvenanceCard({ model }: { model: TravelEntityDetailModel }) {
  return (
    <EntityProvenanceBar
      sources={model.sources}
      types={model.types}
      wikidataId={model.wikidataId}
      wikipediaUrl={model.wikipediaUrl}
    />
  );
}

/** Bottom horizontal discovery shelves so every detail page leads seamlessly into related places. */
export function TravelRelatedShelves({ model }: { model: TravelEntityDetailModel }) {
  return (
    <div className="space-y-8 pt-2">
      {model.relatedPrimaryFailed && <SpaceLoadError title={`${model.relatedPrimaryTitle} didn’t load`} compact />}
      {model.relatedPrimary.length > 0 && (
        <SpaceHorizontalGallery title={model.relatedPrimaryTitle} rows={1}>
          {model.relatedPrimary.map(item => (
            <TravelPlaceCard key={item.id} item={item} compact className="w-[264px] shrink-0 snap-start" />
          ))}
        </SpaceHorizontalGallery>
      )}

      {model.relatedSecondaryTitle && model.relatedSecondaryFailed && (
        <SpaceLoadError title={`${model.relatedSecondaryTitle} didn’t load`} compact />
      )}
      {model.relatedSecondaryTitle && model.relatedSecondary.length > 0 && (
        <SpaceHorizontalGallery title={model.relatedSecondaryTitle} rows={1}>
          {model.relatedSecondary.map(item => (
            <TravelPlaceCard key={item.id} item={item} compact className="w-[264px] shrink-0 snap-start" />
          ))}
        </SpaceHorizontalGallery>
      )}
    </div>
  );
}
