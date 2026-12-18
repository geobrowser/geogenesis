import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { writeGeoDbSpacesCookie } from '~/core/templates/geodb-spaces-gate';
import { TRAVEL_SPACE_ID } from '~/core/templates/space-ids';

import { Main } from './main';
import { claimPageOwnsHeadAtom, debateFullscreenActiveAtom, graphExplorerUnavailableAtom } from '~/atoms';

const mocks = vi.hoisted(() => ({ pathname: '/space/space-1/entity-1' }));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('~/core/state/diff-store', () => ({ useDiff: () => ({ isReviewOpen: false }) }));

let store: ReturnType<typeof createStore>;

beforeEach(() => {
  mocks.pathname = '/space/space-1/entity-1';
  store = createStore();
});

afterEach(() => {
  cleanup();
  writeGeoDbSpacesCookie(null);
  vi.unstubAllEnvs();
});

function renderMain() {
  render(
    <Provider store={store}>
      <Main>
        <div data-testid="page" />
      </Main>
    </Provider>
  );
  const main = screen.getByTestId('page').parentElement;
  if (!main) throw new Error('Expected Main to wrap its children');
  return main;
}

// The page chrome makes the document taller than the viewport. Around a viewport-filling
// takeover that lets the whole thing scroll up under the sticky navbar, clipping the debate.
const CHROME = ['mx-auto', 'max-w-[1200px]', 'pt-8', 'pb-16'];

describe('Main', () => {
  // Same gate as the server routes, so a gated-off Travel space gets the legacy page's chrome.
  it('drops the chrome on a Travel route while the GeoDB gate is on', () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'preview');
    mocks.pathname = `/space/${TRAVEL_SPACE_ID}`;
    const main = renderMain();
    for (const className of CHROME) expect(main).not.toHaveClass(className);
  });

  // Main never remounts, so the flags-dialog toggle must reach it through the store.
  it('follows a gate cookie written while mounted, without a remount', () => {
    writeGeoDbSpacesCookie(true);
    mocks.pathname = `/space/${TRAVEL_SPACE_ID}`;
    const main = renderMain();
    for (const className of CHROME) expect(main).not.toHaveClass(className);

    act(() => writeGeoDbSpacesCookie(false));
    expect(main).toHaveClass(...CHROME);

    act(() => writeGeoDbSpacesCookie(true));
    for (const className of CHROME) expect(main).not.toHaveClass(className);
  });

  it('keeps the chrome on a Travel route by default outside previews and next dev', () => {
    mocks.pathname = `/space/${TRAVEL_SPACE_ID}`;
    expect(renderMain()).toHaveClass(...CHROME);
  });

  it('keeps the chrome on a Travel route when the GeoDB gate cookie is off', () => {
    writeGeoDbSpacesCookie(false);
    mocks.pathname = `/space/${TRAVEL_SPACE_ID}/entity-1`;
    expect(renderMain()).toHaveClass(...CHROME);
  });

  it('wraps an ordinary entity page in the page chrome', () => {
    expect(renderMain()).toHaveClass(...CHROME);
  });

  // A Debate entity page renders the feed from a route that looks like any other entity page,
  // so the pathname can't distinguish it — the view raises this flag instead.
  it('drops the chrome while a full-screen debate is on that same route', () => {
    store.set(debateFullscreenActiveAtom, true);
    const main = renderMain();

    expect(main).toHaveClass('min-w-0', 'flex-1');
    for (const className of CHROME) expect(main).not.toHaveClass(className);
  });

  // The redesigned claim page draws its own full-width panel with its head at the very top, with
  // no navbar above it (GEO-3974).
  it('drops the chrome while the claim page owns the head', () => {
    store.set(claimPageOwnsHeadAtom, true);
    const main = renderMain();
    expect(main).toHaveClass('min-w-0', 'flex-1');
    for (const className of CHROME) expect(main).not.toHaveClass(className);
  });

  // The atom is set after hydration; the server HTML drops the chrome by the page's own marker.
  it('drops the chrome for a claim page in the server HTML, before the atom is set', () => {
    expect(renderMain()).toHaveClass(
      'has-[[data-claim-page]]:mx-0',
      'has-[[data-claim-page]]:max-w-none',
      'has-[[data-claim-page]]:pt-0',
      'has-[[data-claim-page]]:pb-0'
    );
  });

  // By path, so the server render and every hydration order agree: the first paint is the explorer.
  it('drops the chrome on the graph route', () => {
    mocks.pathname = '/explore/graph/entity-1';
    const main = renderMain();
    for (const className of CHROME) expect(main).not.toHaveClass(className);
  });

  it('gives the chrome back on the graph route when the page is not showing the explorer', () => {
    mocks.pathname = '/explore/graph/entity-1';
    store.set(graphExplorerUnavailableAtom, true);
    expect(renderMain()).toHaveClass(...CHROME);
  });

  it('keeps the chrome on other routes', () => {
    for (const pathname of ['/explore/graph', '/explore/graph/entity-1/more', '/space/space-1/entity-1']) {
      mocks.pathname = pathname;
      expect(renderMain()).toHaveClass(...CHROME);
      cleanup();
    }
  });

  it('keeps the chrome off routes that are already full-width', () => {
    mocks.pathname = '/space/space-1/debates';
    const main = renderMain();

    // Individually: `not.toHaveClass(a, b)` only fails when *every* class is present, so the
    // spread form would still pass if one chrome class crept back.
    for (const className of CHROME) expect(main).not.toHaveClass(className);
  });

  it('drops only the vertical padding around a debate room, which fills the viewport itself', () => {
    mocks.pathname = '/debate/0b5c9d41f2a74e0f9d3a8f6e1c2b7a90';
    const main = renderMain();

    expect(main).toHaveClass('mx-auto', 'max-w-[1200px]');
    expect(main).not.toHaveClass('pt-8');
    expect(main).not.toHaveClass('pb-16');
  });

  // The call room is the same shell; the top padding pushed its control bar below the fold.
  it('drops only the vertical padding around a space call, which fills the viewport itself', () => {
    mocks.pathname = '/space/25a3b0d1c4e84f1e9a7b6c5d4e3f2a1b/calls/0b5c9d41f2a74e0f9d3a8f6e1c2b7a90';
    const main = renderMain();

    expect(main).toHaveClass('mx-auto', 'max-w-[1200px]');
    expect(main).not.toHaveClass('pt-8');
    expect(main).not.toHaveClass('pb-16');
  });

  it('keeps the padding on the Calls tab', () => {
    mocks.pathname = '/space/25a3b0d1c4e84f1e9a7b6c5d4e3f2a1b/calls';
    expect(renderMain()).toHaveClass(...CHROME);
  });
});
