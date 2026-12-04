import { cleanup, render, screen, waitFor } from '@testing-library/react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultFeatureFlags, featureFlagsAtom } from '~/core/state/feature-flags';

import { SpaceHomepageSidePanelGate } from './space-homepage-side-panel-gate';

function renderGate(stored?: Partial<typeof defaultFeatureFlags>) {
  const store = createStore();
  if (stored) store.set(featureFlagsAtom, { ...defaultFeatureFlags, ...stored });

  return render(
    <Provider store={store}>
      <SpaceHomepageSidePanelGate>
        <aside>rail</aside>
      </SpaceHomepageSidePanelGate>
    </Provider>
  );
}

describe('SpaceHomepageSidePanelGate', () => {
  afterEach(cleanup);

  // GEO-3908: off for everyone, so the homepage has no `<aside>` and the column falls back to
  // content width.
  it('renders no rail by default', () => {
    const { container } = renderGate();

    expect(container.querySelector('aside')).toBeNull();
  });

  it('renders the rail once the flag is turned on', async () => {
    renderGate({ spaceHomepageSidePanel: true });

    await waitFor(() => expect(screen.queryByText('rail')).not.toBeNull());
  });
});
