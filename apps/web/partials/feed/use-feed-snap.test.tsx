import { act, cleanup, renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FEED_SNAP_POINTER_QUERY, useFeedSnap } from './use-feed-snap';

/** A `matchMedia` whose coarse-pointer answer the test sets, and can change while mounted. */
function stubPointer(coarse: boolean) {
  const state = { coarse, listeners: new Set<() => void>() };
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === FEED_SNAP_POINTER_QUERY && state.coarse;
    },
    media: query,
    addEventListener: (_: string, listener: () => void) => state.listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => state.listeners.delete(listener),
  }));
  return {
    set(next: boolean) {
      state.coarse = next;
      act(() => state.listeners.forEach(listener => listener()));
    },
    listenerCount: () => state.listeners.size,
  };
}

beforeEach(() => stubPointer(true));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useFeedSnap', () => {
  it('snaps the page a card at a time below the navbar, and puts the page back when the feed leaves', () => {
    const root = document.documentElement;
    const { unmount } = renderHook(() => useFeedSnap(true));
    expect(root.style.scrollSnapType).toBe('y mandatory');
    expect(root.style.scrollPaddingTop).toBe('44px');
    expect(document.body.style.scrollSnapAlign).toBe('start');

    unmount();
    expect(root.style.scrollSnapType).toBe('');
    expect(root.style.scrollPaddingTop).toBe('');
    expect(document.body.style.scrollSnapAlign).toBe('');
  });

  // Explore's redesign draws its own sticky head, taller than the navbar: cards rest under it.
  it("rests the cards under the head the feed sits under, and follows it as the window resizes", () => {
    const anchor = document.createElement('div');
    document.body.appendChild(anchor);
    anchor.style.setProperty('--app-head-height', 'calc(3.75rem + 4px)');
    const ref = { current: anchor };
    const root = document.documentElement;
    const { unmount } = renderHook(() => useFeedSnap(true, ref));
    expect(root.style.scrollPaddingTop).toMatch(/^calc\((3.75rem \+ 4px|4px \+ 3.75rem)\)$/);

    anchor.style.setProperty('--app-head-height', '16px');
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(root.style.scrollPaddingTop).toBe('16px');
    unmount();
    anchor.remove();
  });

  it('leaves the page alone until it is enabled', () => {
    const { rerender } = renderHook(({ enabled }) => useFeedSnap(enabled), { initialProps: { enabled: false } });
    expect(document.documentElement.style.scrollSnapType).toBe('');
    rerender({ enabled: true });
    expect(document.documentElement.style.scrollSnapType).toBe('y mandatory');
    rerender({ enabled: false });
    expect(document.documentElement.style.scrollSnapType).toBe('');
  });

  // A trackpad or wheel gesture shorter than half a card would spring back to the card it left.
  it('never snaps the page with a mouse or trackpad', () => {
    stubPointer(false);
    const root = document.documentElement;
    renderHook(() => useFeedSnap(true));
    expect(root.style.scrollSnapType).toBe('');
    expect(root.style.scrollPaddingTop).toBe('');
    expect(document.body.style.scrollSnapAlign).toBe('');
  });

  it('follows the pointer when it changes, and stops listening when the feed leaves', () => {
    const pointer = stubPointer(false);
    const root = document.documentElement;
    const { unmount } = renderHook(() => useFeedSnap(true));
    expect(root.style.scrollSnapType).toBe('');

    pointer.set(true);
    expect(root.style.scrollSnapType).toBe('y mandatory');
    pointer.set(false);
    expect(root.style.scrollSnapType).toBe('');
    expect(root.style.scrollPaddingTop).toBe('');

    unmount();
    expect(pointer.listenerCount()).toBe(0);
  });

  it('does not snap where the pointer cannot be asked about', () => {
    vi.stubGlobal('matchMedia', undefined);
    renderHook(() => useFeedSnap(true));
    expect(document.documentElement.style.scrollSnapType).toBe('');
  });
});
