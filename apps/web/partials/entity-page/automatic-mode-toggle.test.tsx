import { cleanup, render, waitFor } from '@testing-library/react';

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
  mocks.flag = false;
  mocks.createExplainer.mockReset();
});

describe('?type=explainer', () => {
  it('creates an Explainer with the explainerPages flag', async () => {
    mocks.flag = true;
    render(<AutomaticModeToggle />);
    await waitFor(() => expect(mocks.createExplainer).toHaveBeenCalledTimes(1));
  });

  it('does nothing without the flag, since the URL can be typed', async () => {
    render(<AutomaticModeToggle />);
    await new Promise(r => setTimeout(r, 50));
    expect(mocks.createExplainer).not.toHaveBeenCalled();
  });
});
