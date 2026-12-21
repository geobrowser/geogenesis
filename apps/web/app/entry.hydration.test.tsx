import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClaimPageShell } from '~/core/claims/page/claim-page-shell';
import { resetAppHydratedForTests } from '~/core/hooks/use-app-hydrated';
import { DiffProvider } from '~/core/state/diff-store';
import { featureFlagsStorageKey } from '~/core/state/feature-flags';
import { SyncEngineProvider } from '~/core/sync/use-sync-engine';

import { EXPLORE_REDESIGN_SWAP_PENDING_CLASS } from '~/partials/left-nav/app-frame';

import { App } from './entry';

// The launch build: NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT=true.
vi.mock('~/core/state/feature-flag-defaults', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/state/feature-flag-defaults')>()),
  EXPLORE_REDESIGN_ENABLED_BY_DEFAULT: true,
}));
const route = vi.hoisted(() => ({ pathname: '/explore' }));
vi.mock('next/navigation', () => ({
  usePathname: () => route.pathname,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
}));
// What the shell opens on demand, and what mounts only after hydration, renders nothing on either side.
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('~/design-system/client-only', () => ({ ClientOnly: () => null }));

/** Explore's page: its own head takes the navbar's place, which the shell decides from the route. */
function ExploreStandIn() {
  return <div data-testid="explore-page" />;
}

/** The claim page's chrome: its shell owns the head (the atom) and marks the frame (`data-claim-page`). */
function ClaimStandIn() {
  return (
    <ClaimPageShell label="A claim">
      <div data-testid="claim-page" />
    </ClaimPageShell>
  );
}

async function hydrateApp(page: React.ReactElement) {
  const tree = () => (
    <QueryClientProvider client={new QueryClient()}>
      <Provider store={createStore()}>
        <SyncEngineProvider>
          <DiffProvider>
            <App>{page}</App>
          </DiffProvider>
        </SyncEngineProvider>
      </Provider>
    </QueryClientProvider>
  );
  const container = document.createElement('div');
  container.innerHTML = renderToString(tree());
  const serverHtml = container.innerHTML;
  document.body.appendChild(container);
  const recoverable = vi.fn();
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  let root: ReturnType<typeof hydrateRoot> | undefined;
  await act(async () => {
    root = hydrateRoot(container, tree(), { onRecoverableError: recoverable });
  });
  const hydrationErrors = consoleError.mock.calls.filter(call => /hydrat/i.test(String(call[0])));
  consoleError.mockRestore();
  return {
    container,
    serverHtml,
    recoverable,
    hydrationErrors,
    unmount: () => {
      act(() => root?.unmount());
      container.remove();
    },
  };
}

afterEach(() => {
  resetAppHydratedForTests();
  localStorage.clear();
  route.pathname = '/explore';
});

describe('App with the redesign as the default', () => {
  it('server-renders and hydrates Explore with the left nav and no navbar', async () => {
    const app = await hydrateApp(<ExploreStandIn />);
    expect(app.serverHtml).toContain('data-left-nav');
    expect(app.recoverable).not.toHaveBeenCalled();
    expect(app.hydrationErrors).toEqual([]);
    expect(app.container.querySelector('[data-left-nav]')).not.toBeNull();
    expect(app.container.querySelector('[data-app-navbar]')).toBeNull();
    expect(app.container.querySelector('[data-testid="explore-page"]')).not.toBeNull();
    // The redesign's face on its nav, from the server's HTML on (GEO-3999).
    expect(app.container.querySelector('[data-left-nav]')).toHaveClass('font-redesign');
    app.unmount();
  });

  it('server-renders and hydrates a claim page, whose own head then replaces the navbar', async () => {
    route.pathname = '/space/s/c';
    const app = await hydrateApp(<ClaimStandIn />);
    expect(app.serverHtml).toContain('data-left-nav');
    expect(app.serverHtml).toContain('data-claim-page');
    expect(app.recoverable).not.toHaveBeenCalled();
    expect(app.hydrationErrors).toEqual([]);
    expect(app.container.querySelector('[data-claim-page]')).not.toBeNull();
    expect(app.container.querySelector('[data-app-navbar]')).toBeNull();
    expect(app.container.querySelector('[data-claim-page]')).toHaveClass('font-redesign');
    app.unmount();
  });

  // A reader who turned the redesign off hydrates the server's redesign, then gets today's chrome.
  it('hydrates cleanly for a stored override of false, then draws the old chrome', async () => {
    localStorage.setItem(featureFlagsStorageKey, JSON.stringify({ exploreRedesign: false }));
    const app = await hydrateApp(<ExploreStandIn />);
    expect(app.recoverable).not.toHaveBeenCalled();
    expect(app.hydrationErrors).toEqual([]);
    // The server's redesign is hidden until hydration swaps it (the head script's swap mark).
    const marked = (root: Element) =>
      Array.from(root.querySelectorAll('*')).filter(element =>
        element.classList.contains(EXPLORE_REDESIGN_SWAP_PENDING_CLASS)
      );
    const server = document.createElement('div');
    server.innerHTML = app.serverHtml;
    expect(marked(server)).toHaveLength(2);
    await vi.waitFor(() => expect(app.container.querySelector('[data-left-nav]')).toBeNull());
    expect(marked(app.container)).toHaveLength(0);
    // Today's chrome keeps today's face.
    expect(app.container.querySelector('.font-redesign')).toBeNull();
    app.unmount();
  });
});
