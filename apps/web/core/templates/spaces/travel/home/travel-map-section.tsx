'use client';

import cx from 'classnames';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import * as React from 'react';

import type { GeoMapCanvasHandle, GeoMapCanvasPin } from '~/core/templates/primitives/geo-map-canvas';
import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import type { TravelFlagshipCityModel, TravelMapPinModel } from '../models';

/**
 * Dynamically split out the WebGPU map engine so it is never evaluated during SSR
 * and never bundled into non-map routes.
 */
const GeoMapCanvas = dynamic(
  () => import('~/core/templates/primitives/geo-map-canvas').then(mod => mod.GeoMapCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full min-h-[360px] w-full flex-col items-center justify-center gap-2 rounded-xl border border-black/[0.06] bg-gradient-to-br from-[#f3f6fc] via-[#eef3fb] to-[#e7eef9]">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-ctaPrimary/25 border-t-ctaPrimary" />
        <span className="text-[13px] font-medium text-grey-04">Preparing Geo 3D Map…</span>
      </div>
    ),
  }
);

type MapLayerFilter = 'all' | 'city' | 'destination' | 'attraction' | 'airport';

const LAYER_OPTIONS: readonly { id: MapLayerFilter; label: string }[] = [
  { id: 'all', label: 'All Places' },
  { id: 'city', label: 'Flagship Cities' },
  { id: 'destination', label: 'Destinations' },
  { id: 'attraction', label: 'Attractions' },
  { id: 'airport', label: 'Airports' },
];

export interface TravelMapSectionProps {
  mode: 'embedded' | 'full';
  pins: readonly TravelMapPinModel[];
  flagshipCities: readonly TravelFlagshipCityModel[];
  focusedPin?: TravelMapPinModel | null;
  onOpenFullMap?: () => void;
  onSelectCityGuide?: (city: TravelFlagshipCityModel) => void;
}

export function TravelMapSection({
  mode,
  pins,
  flagshipCities,
  focusedPin = null,
  onOpenFullMap,
  onSelectCityGuide,
}: TravelMapSectionProps) {
  const mapRef = React.useRef<GeoMapCanvasHandle>(null);
  const [layer, setLayer] = React.useState<MapLayerFilter>('all');
  const [selectedPin, setSelectedPin] = React.useState<TravelMapPinModel | null>(focusedPin);

  React.useEffect(() => {
    if (!focusedPin) return;
    setSelectedPin(focusedPin);
    mapRef.current?.flyTo(focusedPin.lon, focusedPin.lat, 45_000, 0, 45);
  }, [focusedPin]);

  const filteredPins = React.useMemo(() => {
    if (layer === 'all') return pins;
    if (layer === 'destination') {
      return pins.filter(pin => pin.kind === 'destination' || pin.kind === 'region');
    }
    return pins.filter(pin => pin.kind === layer);
  }, [pins, layer]);

  const canvasPins: GeoMapCanvasPin[] = React.useMemo(
    () =>
      filteredPins.map(pin => ({
        id: pin.id,
        name: pin.name,
        lat: pin.lat,
        lon: pin.lon,
        subtitle: pin.subtitle,
        category: pin.kind,
      })),
    [filteredPins]
  );

  const handleFlyToPin = React.useCallback((pin: TravelMapPinModel, rangeM = 55_000) => {
    setSelectedPin(pin);
    mapRef.current?.flyTo(pin.lon, pin.lat, rangeM, 0, 45);
  }, []);

  const handleSelectCanvasPin = React.useCallback(
    (canvasPin: GeoMapCanvasPin) => {
      const matched = pins.find(p => p.id === canvasPin.id);
      if (matched) setSelectedPin(matched);
    },
    [pins]
  );

  if (mode === 'embedded') {
    const spotlightPins = pins.filter(p => p.kind === 'destination' || p.kind === 'attraction').slice(0, 8);

    return (
      <section aria-labelledby="travel-map-heading" className="space-y-3">
        <div className="flex items-end justify-between gap-4 mobile:flex-col mobile:items-start">
          <div>
            <h2 id="travel-map-heading" className="m-0 text-[20px] leading-snug font-semibold tracking-[-0.015em] text-text">
              Explore on the Geo 3D Map
            </h2>
            <p className="m-0 mt-0.5 text-[13.5px] text-grey-04">
              Stream global tiles in 2D or 3D and fly directly to destinations, landmarks, and cities.
            </p>
          </div>
          {onOpenFullMap && (
            <button
              type="button"
              onClick={onOpenFullMap}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-grey-02 bg-white px-3.5 text-[13px] font-medium text-text transition-colors hover:border-text"
            >
              <span>Full map</span>
              <span aria-hidden>→</span>
            </button>
          )}
        </div>

        {/* Desktop-first 12-col split: 8 cols map / 4 cols quick-fly rail; stacks at <=1023px (lg:) */}
        <div className={cx(TEMPLATE_CARD_SURFACE, 'grid grid-cols-12 gap-4 p-3.5 lg:grid-cols-1')}>
          <div className="relative col-span-8 lg:col-span-1">
            <GeoMapCanvas
              mapRef={mapRef}
              pins={canvasPins}
              initialViewMode="3d"
              heightClassName="h-[390px] mobile:h-[300px]"
              ariaLabel="World travel destinations interactive 3D map"
              selectedPinId={selectedPin?.id ?? null}
              onSelectPin={handleSelectCanvasPin}
            />

            {selectedPin && (
              <div className="absolute right-3 bottom-3 z-20 flex w-[300px] items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/95 p-3 shadow-lg backdrop-blur-md mobile:left-3 mobile:w-auto">
                <div className="min-w-0">
                  <p className="m-0 truncate text-[13.5px] font-semibold text-text">{selectedPin.name}</p>
                  {selectedPin.subtitle && (
                    <p className="m-0 truncate text-[12px] text-grey-04">{selectedPin.subtitle}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Link
                    href={
                      selectedPin.kind === 'city'
                        ? `/space/${selectedPin.spaceId}`
                        : `/space/${selectedPin.spaceId}/${selectedPin.id}`
                    }
                    className="inline-flex h-7 items-center rounded-full bg-text px-3 text-[12px] font-medium text-white transition-colors hover:bg-ctaPrimary"
                  >
                    Open
                  </Link>
                  <button
                    type="button"
                    onClick={() => setSelectedPin(null)}
                    aria-label="Close pin preview"
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-grey-04 hover:bg-grey-01 hover:text-text"
                  >
                    ×
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right rail: Quick city jumps + highlighted pins */}
          <div className="col-span-4 flex flex-col gap-3.5 lg:col-span-1">
            <div>
              <p className="m-0 text-[11px] font-semibold tracking-wider text-grey-04 uppercase">Fly to a City</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {flagshipCities.map(city => (
                  <button
                    key={city.slug}
                    type="button"
                    onClick={() => {
                      const cityPin = pins.find(p => p.id === city.spaceId);
                      if (cityPin) {
                        handleFlyToPin(cityPin, 22_000);
                      } else {
                        mapRef.current?.flyTo(city.coordinates.lon, city.coordinates.lat, 22_000, 0, 45);
                      }
                    }}
                    className={cx(
                      'inline-flex h-7 cursor-pointer items-center rounded-full border px-2.5 text-[12px] font-medium transition-colors',
                      selectedPin?.id === city.spaceId
                        ? 'border-text bg-text text-white'
                        : 'border-grey-02 bg-white text-text hover:border-text'
                    )}
                  >
                    {city.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 border-t border-divider pt-3">
              <p className="m-0 text-[11px] font-semibold tracking-wider text-grey-04 uppercase">Plotted Highlights</p>
              <ul className="m-0 mt-1.5 flex max-h-[245px] list-none flex-col gap-0.5 overflow-y-auto p-0 pr-1">
                {spotlightPins.map(pin => {
                  const isActive = selectedPin?.id === pin.id;
                  return (
                    <li key={pin.id}>
                      <button
                        type="button"
                        onClick={() => handleFlyToPin(pin, 40_000)}
                        className={cx(
                          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors',
                          isActive ? 'bg-ctaTertiary text-ctaPrimary' : 'hover:bg-grey-01'
                        )}
                      >
                        <div className="min-w-0">
                          <p className="m-0 truncate text-[13px] font-medium text-text">{pin.name}</p>
                          {pin.subtitle && <p className="m-0 truncate text-[11px] text-grey-04">{pin.subtitle}</p>}
                        </div>
                        <span className="shrink-0 text-[11px] font-medium text-grey-03">Fly →</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </section>
    );
  }

  // Full Map Explorer tab
  return (
    <section aria-label="Full interactive Travel map" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {LAYER_OPTIONS.map(option => {
            const active = layer === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => setLayer(option.id)}
                className={cx(
                  'inline-flex h-8 cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-medium transition-colors',
                  active ? 'border-text bg-text text-white' : 'border-grey-02 bg-white text-text hover:border-text'
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <span className="text-[13px] font-medium text-grey-04">
          Showing {filteredPins.length.toLocaleString()} geolocated places
        </span>
      </div>

      {/* Quick city jump strip */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] font-semibold tracking-wider text-grey-04 uppercase">Quick jump:</span>
        {flagshipCities.map(city => (
          <button
            key={city.slug}
            type="button"
            onClick={() => {
              const cityPin = pins.find(p => p.id === city.spaceId);
              if (cityPin) handleFlyToPin(cityPin, 18_000);
              else mapRef.current?.flyTo(city.coordinates.lon, city.coordinates.lat, 18_000, 0, 50);
            }}
            className="inline-flex h-7 cursor-pointer items-center rounded-full bg-grey-01 px-3 text-[12px] font-medium text-text transition-colors hover:bg-ctaTertiary hover:text-ctaPrimary"
          >
            {city.name}
          </button>
        ))}
      </div>

      <div className="relative">
        <GeoMapCanvas
          mapRef={mapRef}
          pins={canvasPins}
          initialViewMode="3d"
          heightClassName="h-[min(70vh,620px)] min-h-[420px]"
          ariaLabel="Full-screen Travel 3D map"
          selectedPinId={selectedPin?.id ?? null}
          onSelectPin={handleSelectCanvasPin}
        />

        {selectedPin && (
          <div
            className={cx(
              TEMPLATE_CARD_SURFACE,
              'absolute right-4 bottom-4 z-20 flex w-[340px] flex-col gap-3 bg-white/95 p-4 backdrop-blur-md mobile:left-4 mobile:w-auto'
            )}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <span className="text-[10.5px] font-semibold tracking-wider text-ctaPrimary uppercase">
                  {selectedPin.kind}
                </span>
                <h3 className="m-0 mt-0.5 truncate text-[16px] font-semibold text-text">{selectedPin.name}</h3>
                {selectedPin.subtitle && (
                  <p className="m-0 mt-0.5 text-[12.5px] text-grey-04">{selectedPin.subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedPin(null)}
                aria-label="Close details"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-grey-04 hover:bg-grey-01 hover:text-text"
              >
                ×
              </button>
            </div>

            <div className="flex items-center gap-2">
              {selectedPin.kind === 'city' && onSelectCityGuide ? (
                <button
                  type="button"
                  onClick={() => {
                    const matched = flagshipCities.find(c => c.spaceId === selectedPin.spaceId);
                    if (matched) onSelectCityGuide(matched);
                  }}
                  className="inline-flex h-8 flex-1 cursor-pointer items-center justify-center rounded-full bg-text px-4 text-[13px] font-medium text-white transition-colors hover:bg-ctaPrimary"
                >
                  Browse {selectedPin.name} dining &amp; stays
                </button>
              ) : (
                <Link
                  href={`/space/${selectedPin.spaceId}/${selectedPin.id}`}
                  className="inline-flex h-8 flex-1 items-center justify-center rounded-full bg-text px-4 text-[13px] font-medium text-white transition-colors hover:bg-ctaPrimary"
                >
                  Open place details →
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
