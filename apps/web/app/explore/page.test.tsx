import * as React from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import ExploreRoutePage from './page';

const mocks = vi.hoisted(() => ({ preload: vi.fn(), wallet: vi.fn() }));

vi.mock('react-dom', async importOriginal => ({ ...(await importOriginal<object>()), preload: mocks.preload }));
vi.mock('~/core/auth/server/wallet-session', () => ({ readWalletSession: mocks.wallet }));
vi.mock('~/core/explore/lead-poster-preload', () => ({ readLeadPosterUrls: async () => [] }));
vi.mock('~/partials/explore/explore-page', () => ({ ExplorePage: () => null }));
vi.mock('~/partials/explore/explore-side-panel-container', () => ({ ExploreSidePanelContainer: () => null }));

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
