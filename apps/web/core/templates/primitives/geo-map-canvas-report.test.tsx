import { act, cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

// A map script that fails to evaluate, as when the tiles host serves an error page.
vi.mock('./geo-maps-vendor', () => ({
  GEO_MAPS_WEB_PATH: 'data:text/javascript,throw new Error("boom")',
  GEO_MAPS_WASM_PATH: '/vendor/geo-maps/test.wasm',
}));

const reportGeoDbFailure = vi.hoisted(() => vi.fn());
vi.mock('~/core/io/geodb/report', async importOriginal => ({
  ...(await importOriginal<object>()),
  reportGeoDbFailure,
}));

const { GeoMapCanvas } = await import('./geo-map-canvas');

afterEach(() => cleanup());

describe('GeoMapCanvas script failures', () => {
  it('reports a failed map script once per page, however many maps try it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const pins = [{ id: 'a', name: 'Paris', lat: 48.85, lon: 2.35 }];
    render(
      <>
        <GeoMapCanvas pins={pins} loadOnMount />
        <GeoMapCanvas pins={pins} loadOnMount />
      </>
    );
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
    });
    expect(reportGeoDbFailure).toHaveBeenCalledTimes(1);
    expect(reportGeoDbFailure).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'script_error' }));
  });
});
