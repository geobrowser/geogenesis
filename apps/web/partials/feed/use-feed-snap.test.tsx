import { renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useFeedSnap } from './use-feed-snap';

const mocks = vi.hoisted(() => ({ debatesApp: false }));
vi.mock('~/core/environment/app-variant', () => ({
  get IS_DEBATES_APP() {
    return mocks.debatesApp;
  },
}));
vi.mock('~/core/hooks/use-media-query', () => ({ useMediaQuery: () => true }));

describe('turning the snap on', () => {
  const scrollTo = vi.fn();
  let scrollY = vi.fn(() => 0);
  beforeEach(() => {
    scrollY = vi.fn(() => 0);
    vi.stubGlobal('scrollTo', scrollTo);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY());
  });
  afterEach(() => {
    mocks.debatesApp = false;
    scrollTo.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps the debates app at its top row, and only if the page was there', () => {
    mocks.debatesApp = true;
    const { unmount } = renderHook(() => useFeedSnap(true));
    expect(document.documentElement.style.scrollSnapType).toBe('y mandatory');
    expect(scrollTo).toHaveBeenCalledWith(0, 0);
    unmount();
    scrollTo.mockReset();
    scrollY.mockReturnValue(500);
    renderHook(() => useFeedSnap(true));
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('neither reads nor sets the scroll position in Genesis', () => {
    renderHook(() => useFeedSnap(true));
    expect(scrollY).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
