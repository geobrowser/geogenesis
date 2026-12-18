'use client';

import * as React from 'react';

import type { TravelEntityDetailModel, TravelEntityFactItem } from '../entity-models';
import {
  TravelDetailBreadcrumb,
  TravelDetailHero,
  TravelFactCard,
  TravelLocationMapCard,
  TravelProvenanceCard,
  TravelRelatedShelves,
} from './travel-detail-shell';

const VENUE_EYEBROWS = {
  restaurant: 'Restaurant',
  hotel: 'Hotel & Stay',
  cafe: 'Cafe & Bakery',
  bar: 'Bar & Lounge',
} as const;

/**
 * Shared Hospitality Venue detail template for `Restaurant`, `Hotel`, `Cafe`, and `Bar`.
 * Adapts badges and fact sections between dining (`cuisine`, `michelinStars`) and lodging (`starRating`).
 */
export function HospitalityVenueDetailView({ model }: { model: TravelEntityDetailModel }) {
  const venueKind = model.venueKind ?? 'restaurant';
  const isHotel = venueKind === 'hotel';
  const eyebrow = model.cityContext
    ? `${model.cityContext.name} · ${VENUE_EYEBROWS[venueKind]}`
    : VENUE_EYEBROWS[venueKind];

  const locationValue = [model.neighborhood, model.cityContext?.name, model.country?.name].filter(Boolean).join(', ');

  const highlights: TravelEntityFactItem[] = [
    ...(locationValue ? [{ label: 'Location', value: locationValue }] : []),
    ...(!isHotel && model.cuisine ? [{ label: 'Cuisine', value: model.cuisine }] : []),
    ...(model.priceTier ? [{ label: 'Price tier', value: model.priceTier }] : []),
    ...(model.michelinStars && model.michelinStars > 0
      ? [{ label: 'Michelin Guide', value: `${'★'.repeat(Math.min(3, model.michelinStars))} (${model.michelinStars} star${model.michelinStars > 1 ? 's' : ''})` }]
      : []),
    ...(isHotel && model.starRating ? [{ label: 'Rating', value: `${model.starRating}★ Hotel` }] : []),
    ...(model.openingHours ? [{ label: 'Hours', value: model.openingHours }] : []),
  ];

  const venueFacts: TravelEntityFactItem[] = [
    ...(model.neighborhood ? [{ label: 'Neighborhood', value: model.neighborhood }] : []),
    ...(model.cuisine ? [{ label: isHotel ? 'Style' : 'Culinary style', value: model.cuisine }] : []),
    ...(model.priceTier ? [{ label: 'Price bracket', value: model.priceTier }] : []),
    ...(model.openingHours ? [{ label: 'Opening hours', value: model.openingHours }] : []),
    ...(model.locatedIn.length > 0
      ? [
          {
            label: 'District / Area',
            value: model.locatedIn
              .map(x => x.name)
              .filter(Boolean)
              .join(', '),
          },
        ]
      : []),
    ...model.extraFacts,
  ];

  return (
    <div className="min-h-screen bg-bg pb-20">
      <div className="mx-auto max-w-[1160px] space-y-6 px-6 pt-6 mobile:px-4">
        <TravelDetailBreadcrumb model={model} />

        <TravelDetailHero
          model={model}
          eyebrow={eyebrow}
          badges={
            <>
              {model.michelinStars != null && model.michelinStars > 0 && (
                <span className="inline-flex h-5 items-center rounded-full bg-purple px-2.5 text-[11px] font-semibold text-white">
                  {'★'.repeat(Math.min(3, model.michelinStars))} Michelin
                </span>
              )}
              {model.starRating != null && model.starRating > 0 && (
                <span className="inline-flex h-5 items-center rounded-full bg-text px-2.5 text-[11px] font-semibold text-white">
                  {model.starRating}★ Stay
                </span>
              )}
              {model.priceTier && (
                <span className="inline-flex h-5 items-center rounded-full bg-grey-01 px-2.5 text-[11px] font-semibold text-text">
                  {model.priceTier}
                </span>
              )}
            </>
          }
          primaryAction={
            model.bookingUrl ? (
              <a
                href={model.bookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-text px-5 text-[13px] font-medium text-white transition-colors hover:bg-ctaPrimary"
              >
                <span>{isHotel ? 'Book Stay' : 'Reserve / Official Site'}</span>
                <span aria-hidden>↗</span>
              </a>
            ) : null
          }
          highlights={highlights}
        />

        <div className="grid grid-cols-12 gap-6 lg:grid-cols-1">
          <div className={model.coordinates ? 'col-span-7 space-y-6 lg:col-span-1' : 'col-span-12 space-y-6'}>
            <TravelFactCard title={isHotel ? 'Hotel Details' : 'Dining & Venue Details'} facts={venueFacts} />
          </div>

          {model.coordinates && (
            <div className="col-span-5 lg:col-span-1">
              <TravelLocationMapCard
                id={model.id}
                name={model.name}
                subtitle={[model.neighborhood, model.cityContext?.name].filter(Boolean).join(' · ') || eyebrow}
                coordinates={model.coordinates}
                category={venueKind}
              />
            </div>
          )}
        </div>

        <TravelProvenanceCard model={model} />
        <TravelRelatedShelves model={model} />
      </div>
    </div>
  );
}
