import { cleanup, render, screen } from '@testing-library/react';

import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SpaceChromeGate,
  SpaceHeaderContentContainer,
  SpaceHeaderContentGate,
  isSidebarSeedRoute,
} from './space-chrome-gate';
import { spaceSidebarHasContentAtom } from '~/atoms';

const navigation = vi.hoisted(() => ({
  pathname: '/space/test-space',
  search: '',
}));

// The flag defaults the gate reads, mutable so a case can flip the homepage rail's default. Filled
// from the real definitions, and put back after every case, so every other case sees what ships.
const { flagDefaults, shippedFlagDefaults } = vi.hoisted(() => ({
  flagDefaults: {} as Record<string, boolean>,
  shippedFlagDefaults: {} as Record<string, boolean>,
}));

vi.mock('~/core/state/feature-flags', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/state/feature-flags')>();
  Object.assign(shippedFlagDefaults, actual.defaultFeatureFlags);
  Object.assign(flagDefaults, actual.defaultFeatureFlags);
  return { ...actual, defaultFeatureFlags: flagDefaults };
});

vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

describe('space chrome layout', () => {
  beforeEach(() => {
    navigation.pathname = '/space/test-space';
    navigation.search = '';
  });

  afterEach(cleanup);

  it('renders the wide layout when a rail is present, regardless of route', () => {
    render(<SpaceHeaderContentContainer hasSidebar>Header</SpaceHeaderContentContainer>);

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('with-sidebar');
  });

  it('does not seed the sidebar width on nested space routes, which render no rail', () => {
    navigation.pathname = '/space/test-space/activity';
    const store = createStore();
    store.set(spaceSidebarHasContentAtom, null);

    render(
      <Provider store={store}>
        <SpaceHeaderContentGate serverHasSidebar isExternalTopic={false}>
          Header
        </SpaceHeaderContentGate>
      </Provider>
    );

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('content');
  });

  it('does not seed the sidebar width on authored content tabs, which share the overview URL', () => {
    navigation.search = 'tabId=team-tab';
    const store = createStore();
    store.set(spaceSidebarHasContentAtom, null);

    render(
      <Provider store={store}>
        <SpaceHeaderContentGate serverHasSidebar isExternalTopic={false}>
          Header
        </SpaceHeaderContentGate>
      </Provider>
    );

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('content');
  });

  it('keeps the readable header width when the home page has no sidebar', () => {
    render(<SpaceHeaderContentContainer hasSidebar={false}>Header</SpaceHeaderContentContainer>);

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('content');
  });

  it('hides the shared chrome on debate routes', () => {
    navigation.pathname = '/space/test-space/debates/debate-id';

    render(<SpaceChromeGate>Header</SpaceChromeGate>);

    expect(screen.queryByText('Header')).toBeNull();
  });

  /**
   * Claims joined debates as a full-bleed browse surface: both are reached from Overview's Activity
   * card rather than from the tab bar, and framing either inside the tab bar makes it read as a
   * section of the space page instead of the thing you navigated to.
   */
  it('hides the shared chrome on the claims route', () => {
    navigation.pathname = '/space/test-space/claims';

    render(<SpaceChromeGate>Header</SpaceChromeGate>);

    expect(screen.queryByText('Header')).toBeNull();
  });

  // The two patterns are one rule expressed twice; `/root` has to agree with `/space/<id>`.
  it('hides the shared chrome on the root claims route', () => {
    navigation.pathname = '/root/claims';

    render(<SpaceChromeGate>Header</SpaceChromeGate>);

    expect(screen.queryByText('Header')).toBeNull();
  });

  // Every other tab of the space keeps its header and tabs; only these two are taken over.
  it.each(['/space/test-space', '/space/test-space/about', '/space/test-space/positions'])(
    'keeps the shared chrome on %s',
    pathname => {
      navigation.pathname = pathname;

      render(<SpaceChromeGate>Header</SpaceChromeGate>);

      expect(screen.queryByText('Header')).not.toBeNull();
    }
  );

  // A prefix match would strip the chrome from any route merely starting with the word.
  it('keeps the shared chrome on a route that only starts like claims', () => {
    navigation.pathname = '/space/test-space/claims-map';

    render(<SpaceChromeGate>Header</SpaceChromeGate>);

    expect(screen.queryByText('Header')).not.toBeNull();
  });

  it('collapses the header when the rail reports empty, even if the server seeded a rail', () => {
    navigation.pathname = '/root';
    const store = createStore();
    store.set(spaceSidebarHasContentAtom, false);

    render(
      <Provider store={store}>
        <SpaceHeaderContentGate serverHasSidebar isExternalTopic={false}>
          Header
        </SpaceHeaderContentGate>
      </Provider>
    );

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('content');
  });

  it('keeps the readable width on root until the Explore rail reports content', () => {
    navigation.pathname = '/root';
    const store = createStore();
    store.set(spaceSidebarHasContentAtom, null);

    render(
      <Provider store={store}>
        <SpaceHeaderContentGate serverHasSidebar={false} isExternalTopic={false}>
          Header
        </SpaceHeaderContentGate>
      </Provider>
    );

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('content');
  });

  it('widens the root header once the Explore rail reports content', () => {
    navigation.pathname = '/root';
    const store = createStore();
    store.set(spaceSidebarHasContentAtom, true);

    render(
      <Provider store={store}>
        <SpaceHeaderContentGate serverHasSidebar={false} isExternalTopic={false}>
          Header
        </SpaceHeaderContentGate>
      </Provider>
    );

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('with-sidebar');
  });

  function renderSeededHeader(pathname: string) {
    navigation.pathname = pathname;
    const store = createStore();
    store.set(spaceSidebarHasContentAtom, null);

    render(
      <Provider store={store}>
        <SpaceHeaderContentGate serverHasSidebar isExternalTopic={false}>
          Header
        </SpaceHeaderContentGate>
      </Provider>
    );

    return screen.getByText('Header').dataset.entityPageContentVariant;
  }

  // Community mounts the space rail itself, flag or no flag, so it keeps the wide seed.
  it('keeps a non-root server-seeded header width on Community until a rail has reported', () => {
    expect(renderSeededHeader('/space/test-space/community')).toBe('with-sidebar');
  });

  // GEO-3908: the homepage rail is behind `spaceHomepageSidePanel`, and the server can't read a
  // browser's flags, so the homepage seeds at whatever width the flag's default gives the rail. Off
  // (as shipped), that is content width, and the header never paints wider than the body beneath it.
  it.each(['/space/test-space', '/space/test-space/', '/space/test-space/overview'])(
    'seeds the homepage %s at the width the rail flag defaults to',
    pathname => {
      const railByDefault = shippedFlagDefaults.spaceHomepageSidePanel;

      expect(renderSeededHeader(pathname)).toBe(railByDefault ? 'with-sidebar' : 'content');
    }
  );

  // The seed follows the flag's default rather than a route list, so turning the rail on for
  // everyone seeds the homepage wide again. A hard-coded route list would keep it narrow and
  // every homepage with a rail would jump narrow -> wide on load.
  describe('when the homepage rail is on by default', () => {
    afterEach(() => {
      Object.assign(flagDefaults, shippedFlagDefaults);
    });

    it.each(['/space/test-space', '/space/test-space/overview', '/space/test-space/community'])(
      'seeds %s wide',
      pathname => {
        flagDefaults.spaceHomepageSidePanel = true;

        expect(renderSeededHeader(pathname)).toBe('with-sidebar');
      }
    );

    it('still never seeds an authored tab or a nested route wide', () => {
      flagDefaults.spaceHomepageSidePanel = true;

      expect(renderSeededHeader('/space/test-space/activity')).toBe('content');
    });
  });

  it('widens any tab once its rail reports content, not just the overview routes', () => {
    // A nested route that is not a seed route: the header still widens because the
    // rail itself reported content, so header width follows content on every tab.
    navigation.pathname = '/space/test-space/activity';
    const store = createStore();
    store.set(spaceSidebarHasContentAtom, true);

    render(
      <Provider store={store}>
        <SpaceHeaderContentGate serverHasSidebar={false} isExternalTopic={false}>
          Header
        </SpaceHeaderContentGate>
      </Provider>
    );

    expect(screen.getByText('Header').dataset.entityPageContentVariant).toBe('with-sidebar');
  });
});

describe('isSidebarSeedRoute', () => {
  it.each([
    ['/space/x/community', false, true],
    ['/root/community', false, true],
    ['/space/x', false, false],
    ['/space/x/overview', false, false],
    ['/root', false, false],
    ['/space/x', true, true],
    ['/space/x/overview', true, true],
    ['/space/x/community-map', true, false],
    ['/space/x/debates', true, false],
    [null, true, false],
  ] as const)('%s with the homepage rail %s seeds wide: %s', (pathname, homepageHasRail, expected) => {
    expect(isSidebarSeedRoute(pathname, homepageHasRail)).toBe(expected);
  });
});

/**
 * A person's Debates tab renders the same feed from the same route, but as a tab
 * rather than as the whole surface. Stripping the chrome there takes away the tab
 * bar that got you here.
 */
describe('keepChrome', () => {
  // The suite's cleanup lives in the describe above, so without this the second
  // case reads the first one's DOM and passes whatever the gate does.
  afterEach(cleanup);

  it('keeps the chrome on a debates route when asked', () => {
    navigation.pathname = '/space/f3dab79cb5a3d9d1759656dd5361d1c6/debates';

    render(
      <SpaceChromeGate keepChrome>
        <div>header</div>
      </SpaceChromeGate>
    );

    expect(screen.queryByText('header')).not.toBeNull();
  });

  // A personal space has no Claims tab — it keeps its claims at `/positions` — but the index
  // exception covers both routes so the two patterns stay one rule.
  it('keeps the chrome on a claims route when asked', () => {
    navigation.pathname = '/space/f3dab79cb5a3d9d1759656dd5361d1c6/claims';

    render(
      <SpaceChromeGate keepChrome>
        <div>header</div>
      </SpaceChromeGate>
    );

    expect(screen.queryByText('header')).not.toBeNull();
  });

  it('still strips it everywhere else', () => {
    navigation.pathname = '/space/f3dab79cb5a3d9d1759656dd5361d1c6/debates';

    render(
      <SpaceChromeGate>
        <div>header</div>
      </SpaceChromeGate>
    );

    expect(screen.queryByText('header')).toBeNull();
  });
});
