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
 * Detail template for `Destination`, `TravelRegion`, and Travel-scoped `Place` / `City` entities.
 */
export function DestinationDetailView({ model }: { model: TravelEntityDetailModel }) {
  const isRegion = model.types.some(t => t.name === 'TravelRegion');
  const eyebrow = isRegion ? 'Travel Region' : 'Destination';

  const highlights: TravelEntityFactItem[] = [
    ...(model.country?.name ? [{ label: 'Country', value: model.country.name }] : []),
    ...(model.bestTimeToVisit ? [{ label: 'Best time to visit', value: model.bestTimeToVisit }] : []),
    ...(model.tripDurationDays ? [{ label: 'Recommended stay', value: `${model.tripDurationDays} days` }] : []),
    ...(model.nearestAirport?.name
      ? [
          {
            label: 'Nearest airport',
            value: model.nearestAirport.name,
            href: `/space/${model.spaceId}/${model.nearestAirport.id}`,
          },
        ]
      : []),
    ...(model.annualVisitors ? [{ label: 'Annual visitors', value: formatCompactNumber(model.annualVisitors) }] : []),
    ...(model.wikipediaPageviews
      ? [{ label: 'Annual readers', value: formatCompactNumber(model.wikipediaPageviews) }]
      : []),
  ];

  const planningFacts: TravelEntityFactItem[] = [
    ...(model.bestTimeToVisit ? [{ label: 'Best season', value: model.bestTimeToVisit }] : []),
    ...(model.tripDurationDays ? [{ label: 'Ideal itinerary', value: `${model.tripDurationDays} days` }] : []),
    ...(model.nearestAirport?.name
      ? [
          {
            label: 'Gateway airport',
            value: model.nearestAirport.name,
            href: `/space/${model.spaceId}/${model.nearestAirport.id}`,
          },
        ]
      : []),
    ...(model.visaRequirement ? [{ label: 'Visa regime', value: model.visaRequirement }] : []),
    ...(model.visaFreeDays ? [{ label: 'Visa-free stay', value: `Up to ${model.visaFreeDays} days` }] : []),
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
            model.tripDurationDays ? (
              <span className="inline-flex h-5 items-center rounded-full bg-purple-tint px-2.5 text-[11px] font-semibold text-purple">
                {model.tripDurationDays}-day trip
              </span>
            ) : null
          }
          highlights={highlights}
        />

        <div className="grid grid-cols-12 gap-6 lg:grid-cols-1">
          <div className={model.coordinates ? 'col-span-7 space-y-6 lg:col-span-1' : 'col-span-12 space-y-6'}>
            <TravelFactCard title="Travel Planning & Facts" facts={planningFacts} />
          </div>

          {model.coordinates && (
            <div className="col-span-5 lg:col-span-1">
              <TravelLocationMapCard
                id={model.id}
                name={model.name}
                subtitle={model.country?.name ?? eyebrow}
                coordinates={model.coordinates}
                category="destination"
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
