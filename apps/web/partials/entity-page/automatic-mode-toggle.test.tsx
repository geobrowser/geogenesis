import { cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { AutomaticModeToggle } from './automatic-mode-toggle';

const mocks = vi.hoisted(() => ({ flag: false, createExplainer: vi.fn() }));

vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'a'.repeat(32), entityId: 'b'.repeat(32) }),
  usePathname: () => '/space/x/y',
  useSearchParams: () => new URLSearchParams('edit=true&type=explainer'),
}));
vi.mock('~/core/state/editable-store', () => ({
  useEditable: () => ({ editable: true, setEditable: () => undefined }),
}));
vi.mock('~/core/state/feature-flags', () => ({ readStoredFeatureFlag: () => mocks.flag }));
vi.mock('~/core/sync/use-mutate', () => ({ useMutate: () => ({ storage: { values: { set: vi.fn() } } }) }));
vi.mock('~/core/pages/explainer-store', () => ({ createExplainer: mocks.createExplainer }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  mocks.flag = false;
  mocks.createExplainer.mockReset();
});

// The effect runs after a 500 ms timer; `replaceState` (which runs either way) shows it fired.
async function renderPastTimer() {
  vi.useFakeTimers();
  const replaceState = vi.spyOn(window.history, 'replaceState');
  render(<AutomaticModeToggle />);
  await vi.advanceTimersByTimeAsync(600);
  await vi.dynamicImportSettled();
  expect(replaceState).toHaveBeenCalled();
}

describe('?type=explainer', () => {
  it('creates an Explainer with the explainerPages flag', async () => {
    mocks.flag = true;
    await renderPastTimer();
    expect(mocks.createExplainer).toHaveBeenCalledTimes(1);
  });

  it('does nothing without the flag, since the URL can be typed', async () => {
    await renderPastTimer();
    expect(mocks.createExplainer).not.toHaveBeenCalled();
  });
});
