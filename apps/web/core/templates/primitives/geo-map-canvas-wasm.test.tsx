import { act, cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

// An engine stub that supports WebGPU and records what it was mounted with. Its handle answers
// every method as a no-op, except `then`, so awaiting it doesn't treat it as a promise.
const ENGINE = `
export const isGeoMapWebGpuSupported = async () => true;
export async function mountGeoMap(container, options) {
  globalThis.__geoMapMountOptions = options;
  return new Proxy({}, { get: (_, key) => (key === 'then' ? undefined : () => {}) });
}`;
vi.mock('./geo-maps-vendor', () => ({
  GEO_MAPS_WEB_PATH: `data:text/javascript,${encodeURIComponent(ENGINE)}`,
  GEO_MAPS_WASM_PATH: '/vendor/geo-maps/maps_core-test.wasm',
}));

const { GeoMapCanvas } = await import('./geo-map-canvas');

afterEach(() => cleanup());

describe('GeoMapCanvas wasm', () => {
  it('passes the pinned wasm as an absolute URL, which blob: workers can fetch', async () => {
    render(<GeoMapCanvas pins={[{ id: 'a', name: 'Paris', lat: 48.85, lon: 2.35 }]} loadOnMount />);
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    const options = (globalThis as { __geoMapMountOptions?: { wasmUrl?: string } }).__geoMapMountOptions;
    expect(options?.wasmUrl).toBe(`${window.location.origin}/vendor/geo-maps/maps_core-test.wasm`);
  });
});
