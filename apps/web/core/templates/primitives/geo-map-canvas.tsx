'use client';

import cx from 'classnames';
import * as React from 'react';

import { geoDbRouteTemplate, reportGeoDbFailure } from '~/core/io/geodb/report';

import { GEO_MAPS_WASM_PATH, GEO_MAPS_WEB_PATH } from './geo-maps-vendor';
import type { GeoMapBounds, GeoMapHandle, GeoMapPin, GeoMapsWebModule, MapViewMode } from './geo-maps-types';

export interface GeoMapCanvasPin extends GeoMapPin {
  /** Optional category tag used for visual accenting in fallback & hover states. */
  category?: string;
}

export interface GeoMapCanvasHandle {
  flyTo: (lonDeg: number, latDeg: number, rangeM?: number, headingDeg?: number, tiltDeg?: number) => void;
  fitPins: () => void;
  fitBounds: (bounds: GeoMapBounds) => void;
  zoomByFactor: (factor: number) => void;
  resetView: () => void;
}

export interface GeoMapCanvasProps {
  pins: readonly GeoMapCanvasPin[];
  initialViewMode?: MapViewMode;
  initialBounds?: GeoMapBounds;
  heightClassName?: string;
  ariaLabel?: string;
  selectedPinId?: string | null;
  onSelectPin?: (pin: GeoMapCanvasPin) => void;
  onOpenEntity?: (id: string) => void;
  showControls?: boolean;
  /** Optional ref for parent components to imperatively flyTo or fitPins. */
  mapRef?: React.Ref<GeoMapCanvasHandle>;
  className?: string;
  /** Load the map engine on mount; otherwise only once the map scrolls near the viewport. */
  loadOnMount?: boolean;
  /** Called once when the map starts loading (it was opened or scrolled near). */
  onActivate?: () => void;
}

const MAPS_SCRIPT_TIMEOUT_MS = 20_000;
let mapsScriptFailureReported = false;

/** Once per page: a failing script would otherwise report from every map on it. */
function reportMapsScriptFailure(moduleUrl: string, outcome: 'timeout' | 'script_error') {
  if (mapsScriptFailureReported) return;
  mapsScriptFailureReported = true;
  try {
    const { hostname, pathname } = new URL(moduleUrl, window.location.href);
    reportGeoDbFailure({ host: hostname, route: geoDbRouteTemplate(pathname), outcome });
  } catch {
    // Telemetry never breaks the map.
  }
}

let mapsWebModulePromise: Promise<GeoMapsWebModule> | null = null;
function loadMapsWebModule(): Promise<GeoMapsWebModule> {
  if (!mapsWebModulePromise) {
    // Self-hosted and content-hashed (scripts/geo-maps/vendor.mjs): it runs in our origin.
    const moduleUrl = GEO_MAPS_WEB_PATH;
    // Reported as slow without giving up: the import may still land and mount the map.
    const timer = setTimeout(() => reportMapsScriptFailure(moduleUrl, 'timeout'), MAPS_SCRIPT_TIMEOUT_MS);
    mapsWebModulePromise = (import(/* webpackIgnore: true */ moduleUrl) as Promise<GeoMapsWebModule>).then(
      module => {
        clearTimeout(timer);
        return module;
      },
      err => {
        clearTimeout(timer);
        // Never cache a rejected module load across retries or hot reloads.
        mapsWebModulePromise = null;
        reportMapsScriptFailure(moduleUrl, 'script_error');
        throw err;
      }
    );
  }
  return mapsWebModulePromise;
}

function computePinsSignature(pins: readonly GeoMapPin[]): string {
  if (pins.length === 0) return '0';
  const first = pins[0]!;
  const mid = pins[pins.length >> 1]!;
  const last = pins[pins.length - 1]!;
  return `${pins.length}:${first.id},${first.lat.toFixed(4)},${first.lon.toFixed(4)}:${mid.id}:${last.id}`;
}

/** Computes an SVG viewBox that frames all pins cleanly without clipping edge longitudes like Tokyo/Sydney. */
function computeFallbackViewBox(pins: readonly GeoMapPin[]): string {
  if (pins.length === 0) return '0 0 1000 500';
  if (pins.length === 1) {
    const { x, y } = projectEquirectangular(pins[0]!.lon, pins[0]!.lat);
    const w = 360;
    const h = 210;
    const vx = Math.max(0, Math.min(1000 - w, x - w / 2));
    const vy = Math.max(0, Math.min(500 - h, y - h / 2));
    return `${vx.toFixed(1)} ${vy.toFixed(1)} ${w} ${h}`;
  }
  return '0 0 1000 500';
}
/** Projects `(lon, lat)` onto a 1000x500 equirectangular SVG canvas for the non-WebGPU fallback. */
function projectEquirectangular(lon: number, lat: number): { x: number; y: number } {
  const x = ((lon + 180) / 360) * 1000;
  const y = ((90 - lat) / 180) * 500;
  return { x, y };
}

/**
 * Reusable interactive map powered by `@geo/maps-web` (Geo's WebGPU 2D/3D tile engine streaming
 * from `tiles.geobrowser.io`).
 *
 * Loads `@geo/maps-web` only once the map nears the viewport (or on mount with `loadOnMount`), and
 * degrades to a plotted pin view when WebGPU is unavailable.
 */
export function GeoMapCanvas({
  pins,
  initialViewMode = '3d',
  initialBounds,
  heightClassName = 'h-[420px]',
  ariaLabel = 'Interactive map',
  selectedPinId = null,
  onSelectPin,
  onOpenEntity,
  showControls = true,
  mapRef,
  className,
  loadOnMount = false,
  onActivate,
}: GeoMapCanvasProps) {
  const frameRef = React.useRef<HTMLDivElement>(null);
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [active, setActive] = React.useState(loadOnMount);
  const handleRef = React.useRef<GeoMapHandle | null>(null);
  // The last camera command issued before the map mounted, replayed once it has.
  const pendingCameraRef = React.useRef<((handle: GeoMapHandle) => void) | null>(null);
  const lastSigRef = React.useRef<string>('');
  const latestPinsRef = React.useRef(pins);
  latestPinsRef.current = pins;

  const [viewMode, setViewMode] = React.useState<MapViewMode>(initialViewMode);
  const [status, setStatus] = React.useState<'loading' | 'ready' | 'fallback'>('loading');
  const [hoveredFallbackPin, setHoveredFallbackPin] = React.useState<GeoMapCanvasPin | null>(null);

  const onSelectPinRef = React.useRef(onSelectPin);
  onSelectPinRef.current = onSelectPin;
  const onOpenEntityRef = React.useRef(onOpenEntity);
  onOpenEntityRef.current = onOpenEntity;
  const onActivateRef = React.useRef(onActivate);
  onActivateRef.current = onActivate;

  React.useEffect(() => {
    if (active) onActivateRef.current?.();
  }, [active]);

  React.useImperativeHandle(mapRef, () => {
    const camera = (command: (handle: GeoMapHandle) => void) => {
      if (handleRef.current) command(handleRef.current);
      else pendingCameraRef.current = command;
    };
    return {
      flyTo: (lonDeg, latDeg, rangeM = 35_000, headingDeg, tiltDeg) =>
        camera(handle => handle.flyTo(lonDeg, latDeg, rangeM, headingDeg, tiltDeg)),
      fitPins: () => camera(handle => handle.fitPins()),
      fitBounds: bounds => camera(handle => handle.fitBounds(bounds)),
      zoomByFactor: factor => camera(handle => handle.zoomByFactor(factor)),
      resetView: () =>
        camera(handle => {
          handle.resetElevation();
          handle.resetNorth();
          handle.fitPins();
        }),
    };
  }, []);

  /** Sends the latest pins to the map unless it already shows them. */
  const syncPins = React.useCallback((handle: GeoMapHandle) => {
    const latest = latestPinsRef.current;
    const nextSig = computePinsSignature(latest);
    if (nextSig === lastSigRef.current) return;
    lastSigRef.current = nextSig;
    handle.setPins(latest, latest.length > 0);
  }, []);

  const viewModeRef = React.useRef<MapViewMode>(viewMode);
  viewModeRef.current = viewMode;
  const initialBoundsRef = React.useRef<GeoMapBounds | undefined>(initialBounds);
  initialBoundsRef.current = initialBounds;

  React.useEffect(() => {
    if (active) return;
    const frame = frameRef.current;
    if (!frame || typeof IntersectionObserver === 'undefined') {
      setActive(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer.disconnect();
          setActive(true);
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(frame);
    return () => observer.disconnect();
  }, [active]);

  React.useEffect(() => {
    if (!active) return;
    let disposed = false;
    const host = containerRef.current;
    if (!host) return;

    // Give each effect run its own isolated full-size slot so React Strict Mode's
    // double-mount never stacks two 100%-height `.geo-embed-host` elements in `host`.
    host.replaceChildren();
    const mountSlot = document.createElement('div');
    mountSlot.className = 'h-full w-full';
    host.appendChild(mountSlot);

    setStatus('loading');

    loadMapsWebModule()
      .then(async ({ isGeoMapWebGpuSupported, mountGeoMap }) => {
        if (disposed) return;
        if (!isGeoMapWebGpuSupported()) {
          mountSlot.remove();
          setStatus('fallback');
          return;
        }
        const initialPins = latestPinsRef.current;
        const mountBounds = initialBoundsRef.current;
        const mountViewMode = viewModeRef.current;
        const handle = await mountGeoMap(mountSlot, {
          pins: initialPins,
          initialViewMode: mountViewMode,
          showModeSwitch: false,
          // Pinned with the module, else it fetches the tiles host's latest. Absolute: the decode
          // workers run from blob: URLs, where a relative path can't resolve.
          wasmUrl: new URL(GEO_MAPS_WASM_PATH, window.location.href).href,
          ...(mountBounds ? { initialBounds: mountBounds } : {}),
          onOpenEntity: id => {
            const matched = latestPinsRef.current.find(pin => pin.id === id);
            if (matched) onSelectPinRef.current?.(matched);
            onOpenEntityRef.current?.(id);
          },
        });
        if (disposed) {
          handle.destroy();
          mountSlot.remove();
          return;
        }
        handleRef.current = handle;
        // Props that changed while the mount was pending: their effects found no handle.
        lastSigRef.current = computePinsSignature(initialPins);
        syncPins(handle);
        if (viewModeRef.current !== mountViewMode) handle.setViewMode(viewModeRef.current);
        pendingCameraRef.current?.(handle);
        pendingCameraRef.current = null;
        setStatus('ready');
      })
      .catch(err => {
        mountSlot.remove();
        if (!disposed) {
          console.warn('[GeoMapCanvas] WebGPU map failed to mount; using 2D fallback:', err);
          setStatus('fallback');
        }
      });

    return () => {
      disposed = true;
      handleRef.current?.destroy();
      handleRef.current = null;
      mountSlot.remove();
    };
  }, [active, syncPins]);

  React.useEffect(() => {
    handleRef.current?.setViewMode(viewMode);
  }, [viewMode]);

  React.useEffect(() => {
    if (handleRef.current) syncPins(handleRef.current);
  }, [pins, syncPins]);

  return (
    <div
      ref={frameRef}
      className={cx(
        'relative w-full overflow-hidden rounded-xl border border-black/[0.06] bg-[#eef3fb] [&_.geo-elev-ctrl]:!hidden',
        heightClassName,
        className
      )}
    >
      {/* WebGPU canvas mount host */}
      <div
        ref={containerRef}
        role="region"
        aria-label={ariaLabel}
        className={cx('h-full w-full', status === 'fallback' && 'hidden')}
      />

      {!active && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#f3f6fc] via-[#eef3fb] to-[#e7eef9]">
          <span className="text-[13px] font-medium text-grey-04">Map</span>
        </div>
      )}

      {/* Initial loading shimmer */}
      {active && status === 'loading' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#f3f6fc] via-[#eef3fb] to-[#e7eef9]">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-ctaPrimary/25 border-t-ctaPrimary" />
          <span className="text-[13px] font-medium text-grey-04">Loading 3D Map…</span>
        </div>
      )}

      {/* Interactive non-WebGPU fallback (ensures pins stay explorable on every browser) */}
      {status === 'fallback' && (
        <div
          role="region"
          aria-label={ariaLabel}
          className="relative flex h-full w-full flex-col justify-between bg-gradient-to-b from-[#f4f7fc] via-[#eef3fb] to-[#e6edf8]"
        >
          <svg
            viewBox={computeFallbackViewBox(pins)}
            preserveAspectRatio={pins.length === 1 ? 'xMidYMid slice' : 'xMidYMid meet'}
            className="h-full w-full select-none"
            aria-hidden="false"
          >
            {/* Subtle stylized world landmass silhouettes for non-WebGPU browsers */}
            <g fill="#dce5f5" stroke="#c7d5ec" strokeWidth={0.8}>
              {/* North America */}
              <path d="M55,82 L120,66 L195,62 L265,78 L285,112 L268,148 L242,174 L218,196 L232,216 L216,225 L195,212 L170,185 L138,162 L112,135 L78,118 Z" />
              {/* Greenland */}
              <path d="M335,40 L395,35 L415,62 L382,92 L348,80 Z" />
              {/* South America */}
              <path d="M242,232 L288,236 L332,272 L348,314 L318,368 L292,418 L272,424 L264,382 L252,328 L234,274 Z" />
              {/* Europe */}
              <path d="M465,72 L528,58 L590,64 L610,98 L585,134 L548,146 L505,148 L474,138 L462,108 Z" />
              {/* Africa */}
              <path d="M465,165 L548,158 L612,188 L632,248 L602,315 L562,366 L532,362 L512,308 L488,255 L454,218 Z" />
              {/* Asia */}
              <path d="M602,64 L730,54 L865,68 L915,105 L888,156 L845,196 L792,226 L755,218 L724,242 L688,215 L635,196 L598,158 Z" />
              {/* Japan & SE Asia islands */}
              <path d="M876,142 L898,136 L904,162 L884,174 Z" />
              <path d="M778,242 L826,248 L848,266 L802,272 L772,258 Z" />
              {/* Australia */}
              <path d="M812,302 L895,296 L928,332 L912,374 L848,376 L808,346 Z" />
            </g>

            {/* Subtle graticule lines */}
            {[-60, -30, 0, 30, 60].map(lat => {
              const { y } = projectEquirectangular(0, lat);
              return (
                <line
                  key={`lat-${lat}`}
                  x1={0}
                  x2={1000}
                  y1={y}
                  y2={y}
                  stroke="#cbd6ea"
                  strokeWidth={lat === 0 ? 1 : 0.6}
                  strokeDasharray={lat === 0 ? undefined : '4 6'}
                />
              );
            })}
            {[-120, -60, 0, 60, 120].map(lon => {
              const { x } = projectEquirectangular(lon, 0);
              return (
                <line
                  key={`lon-${lon}`}
                  x1={x}
                  x2={x}
                  y1={0}
                  y2={500}
                  stroke="#cbd6ea"
                  strokeWidth={0.6}
                  strokeDasharray="4 6"
                />
              );
            })}

            {/* Plotted geographic pins */}
            {pins.map(pin => {
              const { x, y } = projectEquirectangular(pin.lon, pin.lat);
              const isSelected = selectedPinId === pin.id || hoveredFallbackPin?.id === pin.id;
              const isCity = pin.category === 'city';
              return (
                <g
                  key={pin.id}
                  transform={`translate(${x}, ${y})`}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredFallbackPin(pin)}
                  onMouseLeave={() => setHoveredFallbackPin(prev => (prev?.id === pin.id ? null : prev))}
                  onClick={() => onSelectPin?.(pin)}
                >
                  {isSelected && <circle r={14} fill="#3963fe" fillOpacity={0.18} />}
                  <circle
                    r={isSelected ? 7.5 : isCity ? 6 : 4.5}
                    fill={isCity ? '#6833ff' : '#3963fe'}
                    stroke="#ffffff"
                    strokeWidth={2}
                  />
                </g>
              );
            })}
          </svg>

          {hoveredFallbackPin && (
            <div className="pointer-events-none absolute bottom-3 left-3 max-w-[260px] rounded-lg border border-black/[0.06] bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm">
              <p className="m-0 truncate text-[13px] font-semibold text-text">{hoveredFallbackPin.name}</p>
              {hoveredFallbackPin.subtitle && (
                <p className="m-0 truncate text-[12px] text-grey-04">{hoveredFallbackPin.subtitle}</p>
              )}
            </div>
          )}

          <div className="pointer-events-none absolute top-3 left-3 rounded-full border border-black/[0.06] bg-white/90 px-3 py-1 text-[12px] font-medium text-grey-04 shadow-sm backdrop-blur-sm">
            {pins.length.toLocaleString()} plotted {pins.length === 1 ? 'place' : 'places'} · 2D pin view
          </div>
        </div>
      )}

      {/* Floating WebGPU Map Controls (2D/3D switcher + zoom + fit) */}
      {showControls && status === 'ready' && (
        <div className="pointer-events-none absolute inset-x-3 top-3 flex items-start justify-between gap-2">
          <div className="pointer-events-auto inline-flex items-center rounded-full border border-black/[0.08] bg-white/95 p-0.5 shadow-lg backdrop-blur-sm">
            <button
              type="button"
              onClick={() => setViewMode('3d')}
              aria-pressed={viewMode === '3d'}
              className={cx(
                'h-7 cursor-pointer rounded-full px-3 text-[12px] font-medium transition-colors',
                viewMode === '3d' ? 'bg-text text-white' : 'text-grey-04 hover:text-text'
              )}
            >
              3D Globe
            </button>
            <button
              type="button"
              onClick={() => setViewMode('2d')}
              aria-pressed={viewMode === '2d'}
              className={cx(
                'h-7 cursor-pointer rounded-full px-3 text-[12px] font-medium transition-colors',
                viewMode === '2d' ? 'bg-text text-white' : 'text-grey-04 hover:text-text'
              )}
            >
              2D Map
            </button>
          </div>

          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-black/[0.08] bg-white/95 p-1 shadow-lg backdrop-blur-sm">
            <button
              type="button"
              onClick={() => handleRef.current?.zoomByFactor(0.65)}
              aria-label="Zoom in"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[15px] font-medium text-text transition-colors hover:bg-grey-01"
            >
              +
            </button>
            <button
              type="button"
              onClick={() => handleRef.current?.zoomByFactor(1.5)}
              aria-label="Zoom out"
              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-[15px] font-medium text-text transition-colors hover:bg-grey-01"
            >
              −
            </button>
            <div className="h-4 w-px bg-divider" />
            <button
              type="button"
              onClick={() => {
                handleRef.current?.resetElevation();
                handleRef.current?.resetNorth();
                handleRef.current?.fitPins();
              }}
              className="h-7 cursor-pointer rounded-full px-2.5 text-[12px] font-medium text-grey-04 transition-colors hover:bg-grey-01 hover:text-text"
            >
              Fit all
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
