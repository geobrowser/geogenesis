'use client';

import cx from 'classnames';
import dynamic from 'next/dynamic';
import * as React from 'react';

import type { GeoMapCanvasHandle, GeoMapCanvasPin } from '~/core/templates/primitives/geo-map-canvas';
import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';
import { TOUCH_HIT_AREA, TOUCH_SCROLL_ROOM } from '~/core/templates/space-app';

import type { TravelFlagshipCityModel, TravelMapPinModel } from '../models';
import { trackTravelMapOpened } from '../travel-analytics';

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
        <span className="text-[13px] font-medium text-grey-04">Preparing 3D Map…</span>
      </div>
    ),
  }
);

/** Shorter on phones, so there's page left to swipe past a map that takes touch drags. */
export const FULL_MAP_HEIGHT = 'h-[min(70vh,620px)] min-h-[420px] mobile:h-[min(60vh,480px)] mobile:min-h-[320px]';

const DEFAULT_NYC_BOUNDS = {
  lonMin: -74.045,
  latMin: 40.685,
  lonMax: -73.945,
  latMax: 40.775,
} as const;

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

  const initialMapBounds = React.useMemo(() => {
    if (focusedPin) {
      const pad = 0.08;
      return {
        lonMin: Math.max(-180, focusedPin.lon - pad),
        latMin: Math.max(-85, focusedPin.lat - pad),
        lonMax: Math.min(180, focusedPin.lon + pad),
        latMax: Math.min(85, focusedPin.lat + pad),
      };
    }
    return DEFAULT_NYC_BOUNDS;
  }, [focusedPin]);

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
    return (
      <section aria-labelledby="travel-map-heading" data-space-surface="map" className="space-y-3">
        <div className="flex items-end justify-between gap-4 mobile:flex-col mobile:items-start">
          <div>
            <h2 id="travel-map-heading" className="m-0 text-[20px] leading-snug font-semibold tracking-[-0.015em] text-text">
              Explore on the 3D Map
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

        <div className={cx(TEMPLATE_CARD_SURFACE, 'flex flex-col gap-3 p-3.5')}>
          <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
            <span className="mr-1 shrink-0 text-[12px] font-medium text-grey-04">Fly to a city</span>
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
                  'inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors',
                  selectedPin?.id === city.spaceId
                    ? 'border-text bg-text text-white'
                    : 'border-grey-02 bg-white text-text hover:border-text'
                )}
              >
                {city.name}
              </button>
            ))}
          </div>

          <GeoMapCanvas
            mapRef={mapRef}
            pins={canvasPins}
            initialViewMode="3d"
            initialBounds={initialMapBounds}
            heightClassName="h-[420px] mobile:h-[300px]"
            onActivate={() => trackTravelMapOpened('discover')}
            ariaLabel="World travel destinations interactive 3D map"
            selectedPinId={selectedPin?.id ?? null}
            onSelectPin={handleSelectCanvasPin}
          />
        </div>
      </section>
    );
  }

  // Full Map Explorer tab
  return (
    <section aria-label="Full interactive Travel map" data-space-surface="map" className="space-y-4">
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
      <div
        className={cx(
          'flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] pb-0.5 [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden',
          TOUCH_SCROLL_ROOM
        )}
      >
        <span className="mr-1 shrink-0 text-[12px] font-medium text-grey-04">Quick jump</span>
        {flagshipCities.map(city => (
          <button
            key={city.slug}
            type="button"
            onClick={() => {
              const cityPin = pins.find(p => p.id === city.spaceId);
              if (cityPin) handleFlyToPin(cityPin, 18_000);
              else mapRef.current?.flyTo(city.coordinates.lon, city.coordinates.lat, 18_000, 0, 50);
            }}
            className={cx(
              'relative inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full bg-grey-01 px-3 text-[12px] font-medium whitespace-nowrap text-text transition-colors hover:bg-ctaTertiary hover:text-ctaPrimary',
              TOUCH_HIT_AREA
            )}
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
          initialBounds={initialMapBounds}
          heightClassName={FULL_MAP_HEIGHT}
          loadOnMount
          onActivate={() => trackTravelMapOpened('map_tab')}
          ariaLabel="Full-screen Travel 3D map"
          selectedPinId={selectedPin?.id ?? null}
          onSelectPin={handleSelectCanvasPin}
        />
      </div>
    </section>
  );
}
