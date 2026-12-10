import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import fs from 'fs';
import { Provider, createStore } from 'jotai';
import path from 'path';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPLORE_FEED_COLUMN_CLASS } from '~/core/explore/explore-layout';

import { EXPLORE_HEAD_SCOPE_CLASS } from './explore-feed-head';
import { ExplorePage } from './explore-page';
import { feedTopicsAtom } from '~/atoms/onboarding-feed-topics';

const mocks = vi.hoisted(() => ({
  flags: {} as Record<string, boolean>,
  feedProps: [] as Record<string, unknown>[],
  smartAccount: null as null | { account: { address: string } },
  followedTopicIds: new Set(['bbbb', 'aaaa']),
  browse: null as null | {
    featured: { id: string; name: string }[];
    editorOf: [];
    memberOf: [];
    featuredError?: boolean;
  },
  topicsFeedProps: [] as Record<string, unknown>[],
}));

// The redesign page loads with next/dynamic in the app; here it is the module, on the first render.
vi.mock('./lazy-explore-redesign-page', async () => ({
  ExploreRedesignPage: (await import('./explore-redesign-page')).ExploreRedesignPage,
}));
vi.mock('~/core/browse/use-browse-sidebar-cache', () => ({
  useCachedBrowseSidebarData: () => mocks.browse,
}));
vi.mock('./explore-topics-feed', () => ({
  ExploreTopicsFeed: (props: Record<string, unknown>) => {
    mocks.topicsFeedProps.push(props);
    return <div data-testid="topics-feed" />;
  },
}));

vi.mock('~/core/state/feature-flags', () => ({
  useFeatureFlag: (id: string) => mocks.flags[id] ?? false,
}));

vi.mock('~/core/hooks/use-awaited-smart-account', () => ({
  useAwaitedSmartAccount: (signedIn: boolean) => ({
    smartAccountAddress: mocks.smartAccount?.account.address ?? null,
    awaitingAccount: signedIn && !mocks.smartAccount,
  }),
}));
// Privy still restoring: the state a reader with a wallet cookie is in on first paint.
vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: false, authenticated: false }),
  useIdentityToken: () => ({ identityToken: null }),
}));
vi.mock('~/core/hooks/use-smart-account', () => ({ useSmartAccount: () => ({ smartAccount: null }) }));
vi.mock('~/core/topics/use-followed-topics', () => ({
  useFollowedTopics: () => ({ topicIds: mocks.followedTopicIds, isLoading: false }),
}));

vi.mock('./explore-welcome-banner', () => ({ ExploreWelcomeBanner: () => <div data-testid="welcome-banner" /> }));
vi.mock('./explore-welcome-card', () => ({ ExploreWelcomeCard: () => <div data-testid="welcome-card" /> }));
// Stubbed alongside its siblings above: the capture reaches Privy and wagmi for the account
// shortcut it offers (GEO-2948), and this suite is about which column the layout reserves.
vi.mock('./explore-live-lobbies-banner', () => ({ ExploreLiveLobbiesBanner: () => null }));
vi.mock('./email-capture-popup', () => ({ ExploreEmailCapturePopup: () => null }));
// GEO-3421: the past-call list is geo-chat's; here only what the feed is handed matters.
const pastCallInterleave = () => ({ cards: new Map(), replaces: new Set<string>() });
vi.mock('~/core/space-calls/recording/explore-past-calls', () => ({
  usePastCallInterleave: (enabled: boolean) => (enabled ? pastCallInterleave : undefined),
}));
vi.mock('~/partials/feed/entity-feed', () => ({
  EntityFeed: (props: Record<string, unknown>) => {
    mocks.feedProps.push(props);
    const [mountedEntry] = React.useState(() => props.entryEntityId);
    return <div data-testid="feed" data-mounted-entry={String(mountedEntry ?? '')} />;
  },
}));

function renderExplore() {
  return render(
    // The panel has its own suites; this one is about whether it is rendered at all. It stands in as
    // an `<aside>` because that element is the thing the layout keys on — see the reflow case below.
    <ExplorePage sidePanel={<aside data-testid="explore-side-panel" />} />
  );
}

beforeEach(() => {
  mocks.flags = {};
  mocks.feedProps = [];
  mocks.smartAccount = null;
  mocks.followedTopicIds = new Set(['bbbb', 'aaaa']);
  mocks.browse = null;
  mocks.topicsFeedProps = [];
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

/**
 * GEO-2914. The panel is hidden on Explore, not removed — so what is pinned here is both halves:
 * that it is gone by default, and that the flag still brings back the real thing.
 */
describe('ExplorePage side panel', () => {
  it('does not render the side panel', () => {
    renderExplore();

    expect(screen.queryByTestId('explore-side-panel')).toBeNull();
    // The feed is still the page, so this is not passing on a page that failed to render.
    expect(screen.getByTestId('feed')).toBeInTheDocument();
  });

  // Hidden rather than deleted: the surface is still built and still fed by the page's own queries,
  // so the flag is the whole of what it takes to have it back.
  it('renders it again when the flag is on', () => {
    mocks.flags = { exploreSidePanel: true };
    renderExplore();

    expect(screen.getByTestId('explore-side-panel')).toBeInTheDocument();
  });

  // The reflow, asserted through its actual mechanism rather than a screenshot: the container is
  // `auto-sidebar`, which widens itself only through `has-[aside]:`. No `<aside>` in the tree is
  // what makes the content take the reclaimed width instead of holding an empty column open.
  it('leaves no aside for the layout to reserve a column for', () => {
    const { container } = renderExplore();

    expect(container.querySelector('aside')).toBeNull();
  });

  it('puts one there when the panel is back, so the container widens for it', () => {
    mocks.flags = { exploreSidePanel: true };
    const { container } = renderExplore();

    expect(container.querySelector('aside')).not.toBeNull();
  });
});

/** GEO-3083. For you is behind a flag, and with it off Explore must not change at all. */
describe('ExplorePage For you sort', () => {
  it('opens on Best with the default sorts when the flag is off', () => {
    renderExplore();

    expect(mocks.feedProps.at(-1)).toMatchObject({ initialSort: 'best', preserveSession: true });
    expect(mocks.feedProps.at(-1)?.sortOptions).toBeUndefined();
  });

  it('opens on For you and offers it first when the flag is on', () => {
    mocks.flags = { forYouFeed: true };
    renderExplore();

    expect(mocks.feedProps.at(-1)).toMatchObject({
      initialSort: 'for-you',
      preserveSession: true,
      sortOptions: ['for-you', 'best', 'top', 'new'],
      followedTopicIds: ['aaaa', 'bbbb'],
    });
  });

  function renderWithHeldPicks(owner: string) {
    const store = createStore();
    store.set(feedTopicsAtom, {
      address: owner,
      topics: [
        { id: 'cccc', name: 'Bitcoin' },
        { id: 'aaaa', name: 'Already followed' },
      ],
    });
    render(
      <Provider store={store}>
        <ExplorePage sidePanel={null} />
      </Provider>
    );
    return store;
  }

  it('counts onboarding picks still waiting to be followed', () => {
    mocks.flags = { forYouFeed: true };
    mocks.smartAccount = { account: { address: '0xA' } };
    renderWithHeldPicks('0xa');

    expect(mocks.feedProps.at(-1)?.followedTopicIds).toEqual(['aaaa', 'bbbb', 'cccc']);
    expect(mocks.feedProps.at(-1)?.pendingTopicFollows).toBe(true);
  });

  it("ignores another account's held picks", () => {
    mocks.flags = { forYouFeed: true };
    mocks.smartAccount = { account: { address: '0xB' } };
    renderWithHeldPicks('0xA');

    expect(mocks.feedProps.at(-1)?.followedTopicIds).toEqual(['aaaa', 'bbbb']);
    expect(mocks.feedProps.at(-1)?.pendingTopicFollows).toBe(false);
  });

  it('ends the onboarding fallback after submission even if the followed topic ids stay the same', () => {
    mocks.flags = { forYouFeed: true };
    mocks.smartAccount = { account: { address: '0xA' } };
    mocks.followedTopicIds = new Set(['aaaa', 'bbbb', 'cccc']);
    const store = renderWithHeldPicks('0xA');
    expect(mocks.feedProps.at(-1)?.pendingTopicFollows).toBe(true);

    act(() => store.set(feedTopicsAtom, { address: '', topics: [] }));

    expect(mocks.feedProps.at(-1)?.followedTopicIds).toEqual(['aaaa', 'bbbb', 'cccc']);
    expect(mocks.feedProps.at(-1)?.pendingTopicFollows).toBe(false);
  });

  // Privy restores the wallet after mount; until then the follows read as empty.
  it('waits for a signed-in account instead of serving Best first', () => {
    mocks.flags = { forYouFeed: true };
    render(<ExplorePage sidePanel={null} walletAddress="0x00000000000000000000000000000000000000aa" />);

    expect(mocks.feedProps.at(-1)?.followedTopicIds).toBeNull();
  });
});

describe('ExplorePage card look (GEO-3963)', () => {
  it("keeps today's cards with exploreRedesign off, on either feed", () => {
    const { unmount } = renderExplore();
    expect(mocks.feedProps.at(-1)?.cardLook).toBe('default');
    unmount();

    mocks.flags = { forYouFeed: true };
    mocks.smartAccount = { account: { address: '0xabc' } };
    renderExplore();
    expect(mocks.feedProps.at(-1)?.cardLook).toBe('default');
  });

  it('draws the redesigned cards with exploreRedesign on, on either feed', () => {
    mocks.flags = { exploreRedesign: true };
    const { unmount } = renderExplore();
    expect(mocks.feedProps.at(-1)?.cardLook).toBe('explore');
    unmount();

    mocks.flags = { exploreRedesign: true, forYouFeed: true };
    mocks.smartAccount = { account: { address: '0xabc' } };
    renderExplore();
    expect(mocks.feedProps.at(-1)?.cardLook).toBe('explore');
  });
});

describe('ExplorePage past calls', () => {
  it('hands the feed nothing to interleave with the flag off', () => {
    renderExplore();
    expect(mocks.feedProps.at(-1)?.interleave).toBeUndefined();
  });

  it('hands it the past calls with the flag on, on either sort', () => {
    mocks.flags = { spaceCalls: true };
    const { unmount } = renderExplore();
    expect(mocks.feedProps.at(-1)?.interleave).toBe(pastCallInterleave);
    unmount();

    mocks.flags = { spaceCalls: true, forYouFeed: true };
    renderExplore();
    expect(mocks.feedProps.at(-1)?.interleave).toBe(pastCallInterleave);
  });
});

it('opens marketing card links on Best with the selection even when For you is enabled', () => {
  mocks.flags = { forYouFeed: true };
  render(<ExplorePage sidePanel={null} entryEntityId="selected" />);
  expect(mocks.feedProps.at(-1)).toMatchObject({
    initialSort: 'best',
    entryEntityId: 'selected',
    sortOptions: ['for-you', 'best', 'top', 'new'],
    followedTopicIds: ['aaaa', 'bbbb'],
  });
});

it.each([false, true])('remounts the feed for a new selected-card URL (For you enabled: %s)', forYouFeed => {
  mocks.flags = { forYouFeed };
  const { rerender } = render(<ExplorePage sidePanel={null} entryEntityId="first" />);
  rerender(<ExplorePage sidePanel={null} entryEntityId="second" />);
  expect(screen.getByTestId('feed')).toHaveAttribute('data-mounted-entry', 'second');
});

// GEO-3966. The top bar: tabs, sort and format own the view, which lives in the URL.
describe('ExplorePage top bar (exploreRedesign)', () => {
  const CRYPTO = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const HISTORY = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  beforeEach(() => {
    mocks.flags = { exploreRedesign: true };
    mocks.browse = {
      featured: [
        { id: CRYPTO, name: 'Crypto' },
        { id: HISTORY, name: 'History' },
      ],
      editorOf: [],
      memberOf: [],
    };
  });

  it('shows Featured and the featured spaces as tabs, and hands the feed the opening view', () => {
    renderExplore();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Featured', 'Crypto', 'History']);
    expect(mocks.feedProps.at(-1)).toMatchObject({
      mix: true,
      view: { sort: 'best', time: null, spaceId: null, format: 'all' },
    });
  });

  // The sidebar query restarts empty at each step of the account resolving: the tabs keep theirs.
  it('keeps the featured tabs while the account resolves, and holds their room on a first load', () => {
    const { rerender } = renderExplore();
    mocks.browse = null;
    rerender(<ExplorePage sidePanel={<aside data-testid="explore-side-panel" />} />);
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Featured', 'Crypto', 'History']);
    expect(document.querySelector('[data-explore-tab-pending]')).toBeNull();
    cleanup();

    // A returning reader: the last visit's tabs, whole, until the list loads.
    renderExplore();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Featured', 'Crypto', 'History']);
    expect(document.querySelector('[data-explore-tab-pending]')).toBeNull();
    cleanup();

    // A first visit: Featured, and room held for the rest.
    window.localStorage.removeItem('geo:explore-featured-tabs');
    renderExplore();
    expect(screen.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Featured']);
    expect(document.querySelectorAll('[data-explore-tab-pending]').length).toBeGreaterThan(0);
  });

  // The server can't see storage, so a returning reader's cold load hydrates the placeholders first.
  it('hydrates a returning reader without a mismatch, then draws their stored tabs', async () => {
    window.localStorage.setItem(
      'geo:explore-featured-tabs',
      JSON.stringify([
        { id: CRYPTO, label: 'Crypto' },
        { id: HISTORY, label: 'History' },
      ])
    );
    mocks.browse = null;
    const page = <ExplorePage sidePanel={<aside data-testid="explore-side-panel" />} />;
    const container = document.createElement('div');
    container.innerHTML = renderToString(page);
    expect(container.querySelectorAll('[data-explore-tab-pending]').length).toBeGreaterThan(0);
    document.body.appendChild(container);
    const recoverable = vi.fn();
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, page, { onRecoverableError: recoverable });
    });
    expect(recoverable).not.toHaveBeenCalled();
    expect(consoleError.mock.calls.filter(call => String(call[0]).includes('hydrat'))).toEqual([]);
    expect([...container.querySelectorAll('[role=tab]')].map(tab => tab.textContent)).toEqual([
      'Featured',
      'Crypto',
      'History',
    ]);
    consoleError.mockRestore();
    act(() => root?.unmount());
    container.remove();
  });

  it('switches the feed and the URL on a tab, without a navigation', () => {
    window.history.replaceState(null, '', '/explore');
    renderExplore();
    act(() => screen.getByRole('tab', { name: 'History' }).click());
    expect(mocks.feedProps.at(-1)?.view).toMatchObject({ spaceId: HISTORY });
    expect(window.location.pathname + window.location.search).toBe(`/explore?tab=${HISTORY}&sort=best`);
  });

  it('opens on the tab and format a shared link names', () => {
    window.history.replaceState(null, '', `/explore?tab=${CRYPTO}&sort=top&time=week&format=claims`);
    renderExplore();
    expect(screen.getByRole('tab', { name: 'Crypto' })).toHaveAttribute('aria-selected', 'true');
    expect(mocks.feedProps.at(-1)?.view).toEqual({ sort: 'top', time: 'week', spaceId: CRYPTO, format: 'claims' });
  });

  it("keeps a card scrolled into view clear of the feed head, without padding the head's own controls", () => {
    const { container } = renderExplore();
    // jsdom applies no stylesheet: the feed's cards carry the head's height as their scroll margin
    // (a debate's tap to play scrolls its card into view) ...
    expect(container.querySelector('main')?.className).toContain('[&_article]:scroll-mt-[var(--app-head-height)]');
    // ... and the page has no root scroll padding, which would scroll the page whenever focus lands
    // on the sticky head (the phone drawer handing it back to ☰).
    const css = fs.readFileSync(path.join(__dirname, '../../styles/styles.css'), 'utf8');
    expect(css).not.toMatch(/scroll-padding-top/);
  });

  it('declares the head height around the head and the feed only, never on <html>', () => {
    const { container } = renderExplore();
    const main = container.querySelector('main')!;
    const scope = main.closest('.contents')!;
    // One wrapper with no box of its own holds both, so the cards read the head they sit under ...
    expect(scope.className).toBe(EXPLORE_HEAD_SCOPE_CLASS);
    expect(scope).toContainElement(container.querySelector('header'));
    // ... and nothing writes a page-wide value: portaled surfaces keep :root's 44px.
    expect(document.documentElement.style.getPropertyValue('--app-head-height')).toBe('');
  });

  it('pages topics alone under the Topics format', () => {
    window.history.replaceState(null, '', `/explore?format=topics&tab=${CRYPTO}`);
    renderExplore();
    expect(screen.getByTestId('topics-feed')).toBeInTheDocument();
    expect(mocks.topicsFeedProps.at(-1)).toMatchObject({ sort: 'best', spaceId: CRYPTO, time: undefined });
  });

  it('opens on For you when it is on, and Best for a marketing card', () => {
    mocks.flags = { exploreRedesign: true, forYouFeed: true };
    const { unmount } = renderExplore();
    expect(mocks.feedProps.at(-1)?.view).toMatchObject({ sort: 'for-you' });
    unmount();
    render(<ExplorePage sidePanel={null} entryEntityId="selected" />);
    expect(mocks.feedProps.at(-1)?.view).toMatchObject({ sort: 'best' });
  });
});

// GEO-3971. The redesign's welcome card replaces the old banner only with the flag on.
describe('ExplorePage welcome', () => {
  it('shows the old welcome banner with the redesign off', () => {
    renderExplore();

    expect(screen.getByTestId('welcome-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('welcome-card')).not.toBeInTheDocument();
    // Only the redesign moves focus to <main>; off, its classes are master's.
    expect(screen.getByRole('main')).toHaveClass('min-w-0 pt-2', { exact: true });
  });

  it('shows the welcome card in the feed column with the redesign on', () => {
    mocks.flags.exploreRedesign = true;
    renderExplore();

    expect(screen.queryByTestId('welcome-banner')).not.toBeInTheDocument();
    expect(screen.getByTestId('welcome-card').parentElement).toHaveClass(EXPLORE_FEED_COLUMN_CLASS);
  });
});
