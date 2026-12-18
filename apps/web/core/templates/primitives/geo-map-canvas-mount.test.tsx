import { act, cleanup, render } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GeoMapCanvasHandle } from './geo-map-canvas';

// An engine whose mount stays pending until the test releases it, recording every handle call.
const ENGINE = `
export const isGeoMapWebGpuSupported = () => true;
export async function mountGeoMap(container, options) {
  const state = (globalThis.__geoMount = { options, calls: [] });
  await new Promise(resolve => { state.release = resolve; });
  return new Proxy({}, {
    get: (_, key) => (key === 'then' ? undefined : (...args) => { state.calls.push([key, ...args]); }),
  });
}`;
vi.mock('./geo-maps-vendor', () => ({
  GEO_MAPS_WEB_PATH: `data:text/javascript,${encodeURIComponent(ENGINE)}`,
  GEO_MAPS_WASM_PATH: '/vendor/geo-maps/maps_core-test.wasm',
}));

const { GeoMapCanvas } = await import('./geo-map-canvas');

type MountState = { options: { pins: unknown[] }; calls: unknown[][]; release: () => void };
const mount = () => (globalThis as { __geoMount?: MountState }).__geoMount;

const settle = () =>
  act(async () => {
    await new Promise(resolve => setTimeout(resolve, 30));
  });

afterEach(() => cleanup());

const PARIS = { id: 'paris', name: 'Paris', lat: 48.85, lon: 2.35 };
const CDG = { id: 'cdg', name: 'Charles de Gaulle', lat: 49.01, lon: 2.55 };

describe('GeoMapCanvas mount race', () => {
  it('applies pins and camera commands that arrived while the mount was pending', async () => {
    const mapRef = React.createRef<GeoMapCanvasHandle>();
    const { rerender } = render(<GeoMapCanvas pins={[PARIS]} loadOnMount mapRef={mapRef} />);
    await settle();
    expect(mount()?.options.pins).toEqual([PARIS]);

    // A streamed shelf adds pins, and "Show on map" flies, before the engine is ready.
    rerender(<GeoMapCanvas pins={[PARIS, CDG]} loadOnMount mapRef={mapRef} />);
    mapRef.current!.flyTo(2.55, 49.01, 20_000, 0, 45);
    await settle();
    expect(mount()!.calls).toEqual([]);

    mount()!.release();
    await settle();
    expect(mount()!.calls).toEqual([
      ['setPins', [PARIS, CDG], true],
      ['flyTo', 2.55, 49.01, 20_000, 0, 45],
    ]);

    // Already shown: the same pins again don't reach the engine.
    rerender(<GeoMapCanvas pins={[PARIS, CDG]} loadOnMount mapRef={mapRef} />);
    await settle();
    expect(mount()!.calls).toHaveLength(2);
  });
});
