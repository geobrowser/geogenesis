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

const TRANSIT_EYEBROWS = {
  airport: 'International Airport',
  airline: 'Commercial Airline',
  'transit-hub': 'Transit Hub',
  'flight-route': 'Flight Route',
} as const;

/**
 * Detail template for `Airport`, `Airline`, `TransitHub`, and `FlightRoute` entities.
 */
export function TransitDetailView({ model }: { model: TravelEntityDetailModel }) {
  const transitKind = model.transitKind ?? 'airport';
  const eyebrow = TRANSIT_EYEBROWS[transitKind];

  const highlights: TravelEntityFactItem[] = [
    ...(model.airlineIata ? [{ label: 'IATA Code', value: model.airlineIata }] : []),
    ...(model.airlineIcao ? [{ label: 'ICAO Code', value: model.airlineIcao }] : []),
    ...(model.country?.name ? [{ label: 'Country', value: model.country.name }] : []),
    ...(model.hubAirport?.name
      ? [{ label: 'Primary Hub', value: model.hubAirport.name, href: `/space/${model.spaceId}/${model.hubAirport.id}` }]
      : []),
  ];

  const facts: TravelEntityFactItem[] = [
    ...(model.airlineIata ? [{ label: 'IATA Designator', value: model.airlineIata }] : []),
    ...(model.airlineIcao ? [{ label: 'ICAO Designator', value: model.airlineIcao }] : []),
    ...(model.country?.name ? [{ label: 'Country', value: model.country.name }] : []),
    ...(model.hubAirport?.name
      ? [{ label: 'Hub Airport', value: model.hubAirport.name, href: `/space/${model.spaceId}/${model.hubAirport.id}` }]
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
              {model.airlineIata && (
                <span className="inline-flex h-6 items-center rounded-md bg-ctaTertiary px-2 font-mono text-[12px] font-semibold text-ctaPrimary">
                  {model.airlineIata}
                </span>
              )}
              {model.airlineIcao && (
                <span className="inline-flex h-6 items-center rounded-md bg-grey-01 px-2 font-mono text-[12px] font-semibold text-grey-05">
                  {model.airlineIcao}
                </span>
              )}
            </>
          }
          highlights={highlights}
        />

        <div className="grid grid-cols-12 gap-6 lg:grid-cols-1">
          <div className={model.coordinates ? 'col-span-7 space-y-6 lg:col-span-1' : 'col-span-12 space-y-6'}>
            <TravelFactCard title="Aviation & Transit Details" facts={facts} />
          </div>

          {model.coordinates && (
            <div className="col-span-5 lg:col-span-1">
              <TravelLocationMapCard
                id={model.id}
                name={model.name}
                subtitle={[model.airlineIata, model.country?.name].filter(Boolean).join(' · ') || eyebrow}
                coordinates={model.coordinates}
                category="airport"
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
