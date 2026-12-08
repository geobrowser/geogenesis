import '@testing-library/jest-dom/vitest';
import { act, cleanup, render } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_HEAD_HEIGHT_VAR, useAppHeadHeight } from './use-app-head-height';

const observed = new Set<Element>();
let resizeCallbacks: (() => void)[] = [];

class FakeResizeObserver {
  constructor(private readonly callback: () => void) {
    resizeCallbacks.push(callback);
  }
  observe(element: Element) {
    observed.add(element);
  }
  unobserve(element: Element) {
    observed.delete(element);
  }
  disconnect() {
    observed.clear();
  }
}

function Head({ height, id }: { height: number; id: string }) {
  const ref = React.useCallback(
    (node: HTMLElement | null) => {
      if (node) node.getBoundingClientRect = () => ({ height }) as DOMRect;
    },
    [height]
  );
  return <header ref={ref} data-app-head data-testid={id} />;
}

function Chrome({ head, enabled = true }: { head: 'navbar' | 'feed' | 'none'; enabled?: boolean }) {
  useAppHeadHeight(enabled);
  // Keyed: the navbar and the feed head are different elements, never one element re-propped.
  return head === 'navbar' ? (
    <Head key="navbar" id="navbar" height={44} />
  ) : head === 'feed' ? (
    <Head key="feed" id="feed" height={60} />
  ) : null;
}

const value = () => document.documentElement.style.getPropertyValue(APP_HEAD_HEIGHT_VAR);

/** Lets the MutationObserver deliver, then runs the frame it scheduled. */
async function flush() {
  await act(async () => {
    await vi.runAllTimersAsync();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  observed.clear();
  resizeCallbacks = [];
  document.documentElement.style.removeProperty(APP_HEAD_HEIGHT_VAR);
});

describe('useAppHeadHeight', () => {
  it('writes the mounted head’s height', () => {
    render(<Chrome head="navbar" />);
    expect(value()).toBe('44px');
  });

  // The race this exists for: on a navbar → feed head navigation the navbar unmounts after the feed
  // head mounted. A head that wrote the variable itself would erase the feed head's value in its
  // cleanup. With one writer the variable follows the attribute to the new head.
  it('follows a swap between heads and keeps the new head’s value', async () => {
    const { rerender } = render(<Chrome head="navbar" />);
    rerender(<Chrome head="feed" />);
    await flush();

    expect(value()).toBe('60px');
    expect([...observed].map(element => element.getAttribute('data-testid'))).toEqual(['feed']);
  });

  it('updates when the head resizes', () => {
    const { getByTestId } = render(<Chrome head="navbar" />);
    getByTestId('navbar').getBoundingClientRect = () => ({ height: 52 }) as DOMRect;
    act(() => resizeCallbacks.forEach(callback => callback()));
    expect(value()).toBe('52px');
  });

  it('falls back to the stylesheet default with no head, and does nothing when off', async () => {
    const { rerender } = render(<Chrome head="navbar" />);
    rerender(<Chrome head="none" />);
    await flush();
    expect(value()).toBe('');

    cleanup();
    render(<Chrome head="navbar" enabled={false} />);
    expect(value()).toBe('');
  });
});
