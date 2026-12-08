/**
 * TypeScript contract for the remote Geo WebGPU 2D/3D map engine
 * (`https://tiles.geobrowser.io/web/v2/maps-web.js`).
 *
 * Kept as type-only declarations so GeoGenesis checks in zero map engine JS or WASM artifacts.
 */

export type MapViewMode = '3d' | '2d';

export interface DecodedBuildingSummary {
  uuidHex: string;
  centroidLon: number;
  centroidLat: number;
  groundM: number;
  totalHeightM: number;
}

export interface GeoMapPin {
  id: string;
  name: string;
  lat: number;
  lon: number;
  subtitle?: string;
}

export interface GeoMapBounds {
  lonMin: number;
  latMin: number;
  lonMax: number;
  latMax: number;
}

export interface GeoMapMountOptions {
  pins?: readonly GeoMapPin[];
  initialViewMode?: MapViewMode;
  showModeSwitch?: boolean;
  cdnUrl?: string;
  wasmUrl?: string;
  maxVramBytes?: number;
  initialBounds?: GeoMapBounds;
  detailInsetPx?: number;
  onOpenEntity?: (id: string, trigger?: HTMLElement) => void;
  onPickBuilding?: (picked: DecodedBuildingSummary | null) => void;
  onViewportChange?: (bounds: GeoMapBounds, zoom: number, userInitiated?: boolean) => void;
}

export interface GeoMapHandle {
  setPins(pins: readonly GeoMapPin[], autoFit?: boolean): void;
  setViewMode(mode: MapViewMode): void;
  flyTo(lonDeg: number, latDeg: number, rangeM: number, headingDeg?: number, tiltDeg?: number): void;
  fitBounds(bounds: GeoMapBounds): void;
  fitPins(): void;
  zoomByFactor(factor: number): void;
  rotateByDeg(deltaDeg: number): void;
  adjustElevationM(deltaM: number): void;
  resetElevation(): void;
  resetNorth(): void;
  destroy(): void;
}

export interface GeoMapsWebModule {
  isGeoMapWebGpuSupported(): boolean;
  mountGeoMap(container: HTMLElement, options?: GeoMapMountOptions): Promise<GeoMapHandle>;
}
