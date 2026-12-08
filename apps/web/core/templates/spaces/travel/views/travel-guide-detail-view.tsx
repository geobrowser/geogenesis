'use client';

import cx from 'classnames';
import Link from 'next/link';
import * as React from 'react';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import type { TravelEntityDetailModel, TravelEntityFactItem } from '../entity-models';
import {
  TravelDetailBreadcrumb,
  TravelDetailHero,
  TravelLocationMapCard,
  TravelProvenanceCard,
  TravelRelatedShelves,
} from './travel-detail-shell';

/**
 * Editorial detail view for curated `TravelGuide` itineraries & city collections.
 */
export function TravelGuideDetailView({ model }: { model: TravelEntityDetailModel }) {
  const eyebrow = model.cityContext ? `${model.cityContext.name} · Travel Guide` : 'Curated Travel Guide';

  const highlights: TravelEntityFactItem[] = [
    ...(model.cityContext ? [{ label: 'Destination', value: model.cityContext.name }] : []),
    ...(model.bestTimeToVisit ? [{ label: 'Best time to visit', value: model.bestTimeToVisit }] : []),
    ...(model.guideStops.length > 0 ? [{ label: 'Curated stops', value: `${model.guideStops.length} places` }] : []),
  ];

  return (
    <div className="min-h-screen bg-bg pb-20">
      <div className="mx-auto max-w-[1160px] space-y-6 px-6 pt-6 mobile:px-4">
        <TravelDetailBreadcrumb model={model} />

        <TravelDetailHero model={model} eyebrow={eyebrow} highlights={highlights} />

        <div className="grid grid-cols-12 gap-6 lg:grid-cols-1">
          <div className={model.coordinates ? 'col-span-7 space-y-4 lg:col-span-1' : 'col-span-12 space-y-4'}>
            <section className={cx(TEMPLATE_CARD_SURFACE, 'p-5')}>
              <h2 className="m-0 text-[16px] font-semibold text-text">Curated Stops</h2>
              {model.guideStops.length === 0 ? (
                <p className="m-0 mt-2 text-[13.5px] text-grey-04">
                  Explore the curated restaurants and hotels for {model.cityContext?.name ?? 'this destination'} below.
                </p>
              ) : (
                <ol className="m-0 mt-3.5 list-none divide-y divide-divider p-0">
                  {model.guideStops.map((stop, idx) => (
                    <li key={stop.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ctaTertiary text-[12px] font-semibold text-ctaPrimary">
                          {idx + 1}
                        </span>
                        <Link
                          href={`/space/${model.spaceId}/${stop.id}`}
                          className="truncate text-[14.5px] font-medium text-text hover:text-ctaPrimary"
                        >
                          {stop.name ?? `Stop ${idx + 1}`}
                        </Link>
                      </div>
                      <Link
                        href={`/space/${model.spaceId}/${stop.id}`}
                        className="shrink-0 text-[12.5px] font-medium text-ctaPrimary hover:underline"
                      >
                        View →
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          </div>

          {model.coordinates && (
            <div className="col-span-5 lg:col-span-1">
              <TravelLocationMapCard
                id={model.id}
                name={model.name}
                subtitle={model.cityContext?.name ?? 'Travel Guide'}
                coordinates={model.coordinates}
                category="city"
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
