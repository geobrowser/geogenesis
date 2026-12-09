import { act, cleanup, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No WebGPU here: the engine stub reports unsupported, so an activated map shows the pin view.
vi.mock('./geo-maps-vendor', () => ({
  GEO_MAPS_WEB_PATH: 'data:text/javascript,export const isGeoMapWebGpuSupported=()=>false;',
  GEO_MAPS_WASM_PATH: '/vendor/geo-maps/test.wasm',
}));

const { GeoMapCanvas } = await import('./geo-map-canvas');

let intersect: (() => void) | null = null;
const observe = vi.fn();

beforeEach(() => {
  intersect = null;
  observe.mockReset();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = () => callback([{ isIntersecting: true }]);
      }
      observe = observe;
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PINS = [{ id: 'a', name: 'Paris', lat: 48.85, lon: 2.35 }];

describe('GeoMapCanvas loading', () => {
  it('shows a static placeholder and loads nothing until the map nears the viewport', async () => {
    render(<GeoMapCanvas pins={PINS} />);
    expect(screen.getByText('Map')).not.toBeNull();
    expect(screen.queryByText('Loading 3D Map…')).toBeNull();
    expect(observe).toHaveBeenCalledTimes(1);

    await act(async () => intersect?.());
    expect(screen.queryByText('Map')).toBeNull();
    expect(await screen.findByText(/2D pin view/)).not.toBeNull();
  });

  it('loads on mount with loadOnMount, without observing', async () => {
    render(<GeoMapCanvas pins={PINS} loadOnMount />);
    expect(screen.queryByText('Map')).toBeNull();
    expect(observe).not.toHaveBeenCalled();
    expect(await screen.findByText(/2D pin view/)).not.toBeNull();
  });

  it('calls onActivate once, when the map starts loading', async () => {
    const onActivate = vi.fn();
    render(<GeoMapCanvas pins={PINS} onActivate={onActivate} />);
    expect(onActivate).not.toHaveBeenCalled();
    await act(async () => intersect?.());
    expect(onActivate).toHaveBeenCalledTimes(1);
  });
});
