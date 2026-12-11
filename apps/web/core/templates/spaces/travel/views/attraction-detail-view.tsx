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
  formatCompactNumber,
} from './travel-detail-shell';

/**
 * Detail template for `Attraction`, `Museum`, and `NationalPark` entities.
 * Highlights visitor logistics (hours, admission, UNESCO status, booking CTA, and 3D map).
 */
export function AttractionDetailView({ model }: { model: TravelEntityDetailModel }) {
  const isMuseum = model.types.some(t => t.name === 'Museum');
  const isPark = model.types.some(t => t.name === 'NationalPark');
  const eyebrow = isMuseum ? 'Museum & Gallery' : isPark ? 'National Park' : 'Attraction & Landmark';

  const highlights: TravelEntityFactItem[] = [
    ...(model.country?.name ? [{ label: 'Country', value: model.country.name }] : []),
    ...(model.neighborhood ? [{ label: 'Neighborhood', value: model.neighborhood }] : []),
    ...(model.openingHours ? [{ label: 'Opening hours', value: model.openingHours }] : []),
    ...(model.admissionFee ? [{ label: 'Admission', value: model.admissionFee }] : []),
    ...(model.nearestAirport?.name
      ? [
          {
            label: 'Nearest airport',
            value: model.nearestAirport.name,
            href: `/space/${model.spaceId}/${model.nearestAirport.id}`,
          },
        ]
      : []),
    ...(model.wikipediaPageviews
      ? [{ label: 'Annual readers', value: formatCompactNumber(model.wikipediaPageviews) }]
      : []),
  ];

  const visitorFacts: TravelEntityFactItem[] = [
    ...(model.openingHours ? [{ label: 'Opening hours', value: model.openingHours }] : []),
    ...(model.admissionFee ? [{ label: 'Tickets & admission', value: model.admissionFee }] : []),
    ...(model.bestTimeToVisit ? [{ label: 'Best time to visit', value: model.bestTimeToVisit }] : []),
    ...(model.locatedIn.length > 0
      ? [
          {
            label: 'Located in',
            value: model.locatedIn
              .map(x => x.name)
              .filter(Boolean)
              .join(', '),
          },
        ]
      : []),
    ...(model.nearestAirport?.name
      ? [
          {
            label: 'Nearest airport',
            value: model.nearestAirport.name,
            href: `/space/${model.spaceId}/${model.nearestAirport.id}`,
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
            model.isUnesco ? (
              <span className="inline-flex h-5 items-center rounded-full bg-text px-2.5 text-[11px] font-medium text-white">
                UNESCO
              </span>
            ) : null
          }
          primaryAction={
            model.bookingUrl ? (
              <a
                href={model.bookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-text px-5 text-[13px] font-medium text-white transition-colors hover:bg-ctaPrimary"
              >
                <span>Tickets &amp; Official Site</span>
                <span aria-hidden>↗</span>
              </a>
            ) : null
          }
          highlights={highlights}
        />

        <div className="grid grid-cols-12 gap-6 lg:grid-cols-1">
          <div className={model.coordinates ? 'col-span-7 space-y-6 lg:col-span-1' : 'col-span-12 space-y-6'}>
            <TravelFactCard title="Visitor Guide & Details" facts={visitorFacts} />
          </div>

          {model.coordinates && (
            <div className="col-span-5 lg:col-span-1">
              <TravelLocationMapCard
                id={model.id}
                name={model.name}
                subtitle={[model.neighborhood, model.country?.name].filter(Boolean).join(' · ') || eyebrow}
                coordinates={model.coordinates}
                category="attraction"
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
