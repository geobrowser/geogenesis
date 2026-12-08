'use client';

import cx from 'classnames';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import * as React from 'react';

import type { GeoPoint } from '~/core/io/geodb';
import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import type { TravelEntityDetailModel, TravelEntityFactItem } from '../entity-models';
import { TravelPlaceCard } from '../home/travel-cards';
import { TravelHorizontalGallery } from '../home/travel-horizontal-gallery';
import { TRAVEL_SPACES } from '../ontology';
import { TravelShareButton } from '../share/travel-share-dialog';
import { AddToTripControl } from '../trips/add-to-trip-control';
import { tripItemFromEntityDetail } from '../trips-store';

const GeoMapCanvas = dynamic(
  () => import('~/core/templates/primitives/geo-map-canvas').then(mod => mod.GeoMapCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[320px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-black/[0.06] bg-gradient-to-br from-[#f3f6fc] via-[#eef3fb] to-[#e7eef9]">
        <div className="h-5 w-5 animate-spin rounded-full border-2 border-ctaPrimary/25 border-t-ctaPrimary" />
        <span className="text-[12.5px] font-medium text-grey-04">Loading 3D Map…</span>
      </div>
    ),
  }
);

export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return value.toLocaleString();
}

/** Breadcrumb strip returning cleanly to Travel Home or the enclosing City/Subspace. */
export function TravelDetailBreadcrumb({ model }: { model: TravelEntityDetailModel }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-grey-04">
        <Link
          href={`/space/${TRAVEL_SPACES.ROOT}`}
          className="inline-flex items-center gap-1 text-grey-04 transition-colors hover:text-text"
        >
          <span aria-hidden>←</span>
          <span>Travel</span>
        </Link>
        {model.cityContext && (
          <>
            <span aria-hidden className="text-grey-03">
              /
            </span>
            <Link
              href={`/space/${TRAVEL_SPACES.ROOT}?tab=eat-and-stay`}
              className="text-grey-04 transition-colors hover:text-text"
            >
              {model.cityContext.name}
            </Link>
          </>
        )}
        {!model.cityContext && model.country?.name && (
          <>
            <span aria-hidden className="text-grey-03">
              /
            </span>
            <span className="text-grey-04">{model.country.name}</span>
          </>
        )}
        <span aria-hidden className="text-grey-03">
          /
        </span>
        <span className="truncate text-text">{model.name}</span>
      </nav>

      <Link
        href={`/space/${TRAVEL_SPACES.ROOT}?tab=trips`}
        className="inline-flex h-7 items-center gap-1 rounded-full border border-grey-02 bg-white px-3 text-[12px] font-medium text-text transition-colors hover:border-text"
      >
        <span>My Trips</span>
        <span aria-hidden>→</span>
      </Link>
    </div>
  );
}

/** Editorial split hero: large photographic showcase on left + structured title, badges, summary & actions on right. */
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
          <div className="relative col-span-7 min-h-[320px] max-h-[440px] overflow-hidden rounded-l-xl bg-grey-01 lg:col-span-1 lg:aspect-[16/9] lg:min-h-[240px] lg:rounded-t-xl lg:rounded-bl-none">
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
              <span className="text-[11.5px] font-semibold tracking-wider text-ctaPrimary uppercase">{eyebrow}</span>
              {badges}
            </div>

            <h1 className="m-0 text-[30px] leading-[1.12] font-semibold tracking-[-0.02em] text-text mobile:text-[24px]">
              {model.name}
            </h1>

            {model.description && (
              <p className="m-0 text-[14.5px] leading-relaxed text-grey-04">{model.description}</p>
            )}
          </div>

          {highlights && highlights.length > 0 && (
            <dl className="m-0 grid grid-cols-2 gap-3 border-t border-divider pt-4">
              {highlights.slice(0, 4).map(item => (
                <div key={item.label} className="min-w-0">
                  <dt className="text-[11px] font-semibold tracking-wider text-grey-04 uppercase">{item.label}</dt>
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
            <TravelShareButton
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

/** Structured At-a-Glance facts card. */
export function TravelFactCard({
  title,
  facts,
}: {
  title: string;
  facts: readonly TravelEntityFactItem[];
}) {
  if (facts.length === 0) return null;
  return (
    <section className={cx(TEMPLATE_CARD_SURFACE, 'p-5')}>
      <h2 className="m-0 text-[16px] font-semibold text-text">{title}</h2>
      <dl className="m-0 mt-3.5 grid grid-cols-2 gap-x-6 gap-y-3.5 mobile:grid-cols-1">
        {facts.map(fact => (
          <div key={`${fact.label}-${fact.value}`} className="min-w-0 border-t border-divider/80 pt-2.5">
            <dt className="text-[11px] font-semibold tracking-wider text-grey-04 uppercase">{fact.label}</dt>
            <dd className="m-0 mt-0.5 text-[14px] font-medium text-text">
              {fact.href ? (
                <Link href={fact.href} className="text-ctaPrimary hover:underline">
                  {fact.value}
                </Link>
              ) : (
                fact.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Interactive Geo 3D/2D map card centered on the entity's coordinates. */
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
      />
    </section>
  );
}

/** Transparent Geo Knowledge Graph provenance + entity types strip. */
export function TravelProvenanceCard({ model }: { model: TravelEntityDetailModel }) {
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-divider bg-white/80 px-4 py-3 text-[12px] text-grey-04">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-text">Sources</span>
        {model.sources.map(src => (
          <span
            key={src.spaceId}
            className="inline-flex items-center gap-1 rounded-full bg-grey-01 px-2.5 py-0.5 text-[11.5px] font-medium text-grey-05"
          >
            <span>{src.spaceName}</span>
            <span className="text-grey-03">· {src.statementCount} facts</span>
          </span>
        ))}
        {model.types.slice(0, 4).map(t => (
          <span
            key={t.id}
            className="inline-flex items-center rounded-full border border-divider bg-white px-2 py-0.5 text-[11px] text-grey-04"
          >
            {t.name ?? t.id.slice(0, 8)}
          </span>
        ))}
      </div>

      <div className="flex items-center gap-3">
        {model.wikidataId && (
          <a
            href={`https://www.wikidata.org/wiki/${encodeURIComponent(model.wikidataId)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-ctaPrimary hover:underline"
          >
            Wikidata {model.wikidataId} ↗
          </a>
        )}
      </div>
    </section>
  );
}

/** Bottom horizontal discovery shelves so every detail page leads seamlessly into related places. */
export function TravelRelatedShelves({ model }: { model: TravelEntityDetailModel }) {
  return (
    <div className="space-y-8 pt-2">
      {model.relatedPrimary.length > 0 && (
        <TravelHorizontalGallery title={model.relatedPrimaryTitle} rows={1}>
          {model.relatedPrimary.map(item => (
            <TravelPlaceCard key={item.id} item={item} compact className="w-[264px] shrink-0 snap-start" />
          ))}
        </TravelHorizontalGallery>
      )}

      {model.relatedSecondaryTitle && model.relatedSecondary.length > 0 && (
        <TravelHorizontalGallery title={model.relatedSecondaryTitle} rows={1}>
          {model.relatedSecondary.map(item => (
            <TravelPlaceCard key={item.id} item={item} compact className="w-[264px] shrink-0 snap-start" />
          ))}
        </TravelHorizontalGallery>
      )}
    </div>
  );
}
