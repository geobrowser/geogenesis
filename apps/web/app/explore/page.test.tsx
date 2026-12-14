import * as React from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import ExploreRoutePage, { generateMetadata } from './page';

const mocks = vi.hoisted(() => ({ preload: vi.fn(), wallet: vi.fn(), debatesApp: false }));

vi.mock('react-dom', async importOriginal => ({ ...(await importOriginal<object>()), preload: mocks.preload }));
vi.mock('~/core/auth/server/wallet-session', () => ({ readWalletSession: mocks.wallet }));
vi.mock('~/core/explore/lead-poster-preload', () => ({ readLeadPosterUrls: async () => [] }));
vi.mock('~/partials/explore/explore-page', () => ({ ExplorePage: () => null }));
vi.mock('~/partials/explore/explore-side-panel-container', () => ({ ExploreSidePanelContainer: () => null }));

vi.mock('~/core/debates/server/debate-link-metadata', () => ({
  debateLinkMetadata: async (id: string, host: string) => ({ title: `${id}@${host}` }),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ host: 'debates.geobrowser.io' }) }));
vi.mock('~/core/environment/app-variant', async importOriginal => ({
  ...(await importOriginal<object>()),
  get IS_DEBATES_APP() {
    return mocks.debatesApp;
  },
}));

const SPACE = 'a'.repeat(32);

async function renderPage(params: Record<string, string>) {
  return ExploreRoutePage({ searchParams: Promise.resolve(params) }) as Promise<React.ReactElement>;
}

/** Whether the route asked for the lead stills (the `LeadPosterPreload` boundary after the page). */
function preloadsStills(tree: React.ReactElement): boolean {
  const children = React.Children.toArray((tree.props as { children: React.ReactNode }).children);
  return children.some(child => React.isValidElement(child) && child.type === React.Suspense);
}

beforeEach(() => {
  mocks.debatesApp = false;
  mocks.preload.mockReset();
  mocks.wallet.mockResolvedValue(null);
  vi.stubEnv('NEXT_PUBLIC_FOR_YOU_ENABLED', 'false');
});

describe('Explore route preloads', () => {
  it('preloads Best and its lead stills for the opening view, with or without sort=best', async () => {
    for (const params of [{}, { sort: 'best' }, { utm_source: 'x' }] as Record<string, string>[]) {
      mocks.preload.mockReset();
      const tree = await renderPage(params);
      expect(mocks.preload).toHaveBeenCalledWith('/api/explore/feed?sort=best&public=1', expect.anything());
      expect(preloadsStills(tree)).toBe(true);
    }
  });

  it('preloads nothing when the link names another tab, sort or format', async () => {
    for (const params of [
      { tab: SPACE },
      { sort: 'new' },
      { sort: 'top', time: 'week' },
      { format: 'topics' },
    ] as Record<string, string>[]) {
      mocks.preload.mockReset();
      const tree = await renderPage(params);
      expect(mocks.preload).not.toHaveBeenCalled();
      expect(preloadsStills(tree)).toBe(false);
    }
  });
});

describe('the linked card', () => {
  const ID = '01a13b2c93b4702384da0926a56c265a';
  const DASHED = '01A13B2C-93B4-7023-84DA-0926A56C265A';
  const entryOf = async (params: Record<string, string>) => {
    const tree = await renderPage(params);
    const [page] = React.Children.toArray((tree.props as { children: React.ReactNode }).children);
    return (page as React.ReactElement<{ entryEntityId: string | null }>).props.entryEntityId;
  };
  const metadata = (params: Record<string, string>) => generateMetadata({ searchParams: Promise.resolve(params) });

  it('is `entry`, and in the debates app the old `debate` too', async () => {
    expect(await entryOf({ entry: DASHED })).toBe(ID);
    expect(await entryOf({ debate: DASHED })).toBeNull();
    mocks.debatesApp = true;
    expect(await entryOf({ debate: DASHED, utm_source: 'x' })).toBe(ID);
    expect(await entryOf({ debate: ID })).toBe(ID);
    // Anything else opens plain Explore.
    expect(await entryOf({ debate: 'nonsense' })).toBeNull();
  });

  it('unfurls as the debate in the debates app only', async () => {
    expect(await metadata({ entry: ID })).toEqual({});
    mocks.debatesApp = true;
    expect(await metadata({ debate: DASHED })).toEqual({ title: `${ID}@debates.geobrowser.io` });
    expect(await metadata({})).toEqual({});
  });
});
