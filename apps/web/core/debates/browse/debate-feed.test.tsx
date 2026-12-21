import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { Provider, createStore } from 'jotai';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { type Debate, GeoChatRequestError } from '~/core/debates/api';
import { tappedDebateAtom } from '~/core/debates/debate-playback-gate';

import {
  DEBATE_CARD_WIDE_WRAPS_BELOW,
  DEBATE_CARD_WRAPS_BELOW,
  debateCardColumnWidth,
} from './debate-card-column-width';
import { DebatesBrowseFeed } from './debate-feed';
import type { FullscreenQueue } from './use-fullscreen-queue';
import { debateFeedPanelAtom, debateFullscreenActiveAtom, entitySidePanelAtom } from '~/atoms';

const mocks = vi.hoisted(() => ({
  debates: [] as Debate[],
  claims: [] as Array<{
    id: string;
    relations: Array<{ type: { id: string }; toEntity: { id: string; name: string } }>;
  }>,
  /** null = every debate reads as processed (the common-case default). */
  processedIds: null as string[] | null,
  mediaLoading: false,
  mediaError: false,
  /** Debate entity ids in "Best" order. Empty = the ranking covers nothing, so recency stands. */
  bestOrderIds: [] as string[],
  bestOrderLoading: false,
  /** Whether the viewer may remove the debate: its space's editors and its debaters. */
  canRemove: false,
  isMediaAdmin: false,
  /** The anchor fetched by id when it is not in the space listing (GEO-2764). */
  anchorDebate: null as ReturnType<typeof completedDebate> | null,
  anchorLoading: false,
  anchorError: null as Error | null,
  /** Whether the feed asked for the anchor by id on its last render. */
  anchorEnabled: false,
  /** The space listing still loading. */
  listLoading: false,
  /** What the stub player reports through `onPlaybackState`. */
  playerState: { ready: false, playing: false, autoplayBlocked: false, error: false },
  captured: [] as Array<{ event: string; properties: Record<string, unknown> }>,
  /** The page's path and query string, for the deep links the feed reads. */
  pathname: '/space/space-1/debate-1',
  search: '',
  /** Each debate's moments read, by id; a debate not listed has no moments (GEO-3833). */
  moments: {} as Record<string, { status: 'loading' | 'ready' | 'error'; moments: Array<{ id: string }> }>,
  /** Whether the feed asked for the space's listing on its last render (not for a queue, GEO-3973). */
  spaceListEnabled: true,
  /** What `useQueuedDebates` reads back for a queue (GEO-3973). */
  queued: {
    debates: [] as Array<{ debate: Debate; spaceId: string }>,
    firstSettled: true,
    exhausted: false,
  },
  router: { back: vi.fn(), push: vi.fn() },
  /** The debate's media read, which carries the turns that place a moment on the recordings. */
  media: { data: undefined, isError: false } as { data: unknown; isError: boolean },
}));

// The viewer loads with next/dynamic in the app; here it is the module itself, drawn on the first render.
vi.mock('./lazy-immersive-viewer', async () => {
  const viewer = await import('./immersive-viewer');
  return { ImmersiveViewerItem: viewer.ImmersiveViewerItem, ImmersiveViewerShell: viewer.ImmersiveViewerShell };
});
vi.mock('./use-queued-debates', () => ({
  useQueuedDebates: (entries: readonly unknown[]) =>
    entries.length > 0 ? mocks.queued : { debates: [], firstSettled: true, exhausted: true },
}));

/** 1 s into a clip cut at 40 s: 41 s on a debate whose two clocks agree. */
const AT_41S = {
  moment: {
    id: 'm1',
    debateStartMs: 40_000,
    debateEndMs: 50_000,
    cutStartMs: 40_000,
    cutEndMs: 50_000,
    durationMs: 10_000,
    captions: [],
  },
  clipMs: 1_000,
};

vi.mock('../moments-player/use-debate-moments', () => ({
  useDebateMoments: (id: string, { enabled }: { enabled?: boolean } = {}) =>
    enabled
      ? (mocks.moments[id] ?? { status: 'ready', moments: [], slotNames: {} })
      : { status: 'loading', moments: [], slotNames: {} },
}));
vi.mock('~/core/debates/moments-player/moments-card-player', () => ({
  MomentsCardPlayer: ({
    debate,
    active,
    mountMedia,
    barOverClip,
    surface,
    onShowFullDebate,
  }: {
    debate: Debate;
    active: boolean;
    mountMedia: boolean;
    barOverClip?: boolean;
    surface?: string;
    onShowFullDebate: (start: unknown) => void;
  }) => (
    <div
      data-testid={`reel-${debate.id}`}
      data-active={String(active)}
      data-mount-media={String(mountMedia)}
      data-bar-over-clip={String(Boolean(barOverClip))}
      data-surface={surface}
    >
      <button type="button" onClick={() => onShowFullDebate(AT_41S)}>
        Full debate
      </button>
    </div>
  ),
}));

vi.mock('~/core/analytics', () => ({
  capture: (event: string, properties: Record<string, unknown> = {}) => mocks.captured.push({ event, properties }),
}));

type ObserverRecord = {
  callback: IntersectionObserverCallback;
  elements: Set<Element>;
  instance: IntersectionObserver;
};

let observers: ObserverRecord[] = [];

vi.mock('~/core/debates/hooks', () => ({
  useSpaceDebates: (_spaceId: string, enabled: boolean) => (
    (mocks.spaceListEnabled = enabled),
    mocks.listLoading
      ? { data: undefined, isLoading: true, error: null }
      : { data: { debates: mocks.debates }, isLoading: false, error: null }
  ),
  useProcessedVideoDebateIds: () => ({
    processedIds: mocks.processedIds ?? mocks.debates.map(debate => debate.id),
    isLoading: mocks.mediaLoading,
    hasError: mocks.mediaError,
  }),
  useDebateMedia: () => mocks.media,
  useDebate: (_id: string, enabled: boolean) => {
    mocks.anchorEnabled = enabled;
    return { data: mocks.anchorDebate, isLoading: mocks.anchorLoading, error: mocks.anchorError };
  },
}));

vi.mock('./use-debates-best-order', async () => {
  // Keyed exactly as the real hook keys it, so the feed's own lookup is what's under test.
  const { ID } = await import('~/core/id');
  return {
    useDebatesBestOrder: () => ({
      rankByDebateId: new Map(mocks.bestOrderIds.map((id, index) => [ID.uuidToHex(id), index])),
      isLoading: mocks.bestOrderLoading,
      isError: false,
    }),
  };
});

vi.mock('~/core/hooks/use-space', () => ({
  useSpace: (spaceId: string) => ({
    space: { entity: { name: spaceId === 'space-2' ? 'Travel' : 'Fashion', image: null } },
    isLoading: false,
  }),
}));

// PrefetchLink hydrates the entity it points at on hover, so it reaches for the sync engine and
// the router. Stubbing those keeps the real anchor — and therefore the real hrefs — under test.
vi.mock('~/core/sync/use-sync-engine', () => ({
  useSyncEngine: () => ({ hydrate: vi.fn() }),
}));
vi.mock('next/navigation', async () => {
  const actual = await vi.importActual<typeof import('next/navigation')>('next/navigation');
  return {
    ...actual,
    useRouter: () => ({ prefetch: vi.fn(), push: mocks.router.push, replace: vi.fn(), back: mocks.router.back }),
    usePathname: () => mocks.pathname,
    useSearchParams: () => new URLSearchParams(mocks.search),
  };
});

vi.mock('~/core/sync/use-store', () => ({
  useQueryEntities: () => ({ entities: mocks.claims, isLoading: false }),
}));

vi.mock('./debate-feed-player', async () => {
  const React = await import('react');
  return {
    DebateFeedPlayer: ({
      debate,
      active,
      preload,
      buffer,
      releaseMedia,
      holdFullPlayback,
      framed,
      onOpenClaims,
      onPlaybackState,
      initialSeekSeconds,
      topRight,
    }: {
      debate: Debate;
      active: boolean;
      preload?: boolean;
      buffer?: boolean;
      releaseMedia?: boolean;
      holdFullPlayback?: boolean;
      framed?: boolean;
      onOpenClaims?: () => void;
      onPlaybackState?: (state: typeof mocks.playerState) => void;
      initialSeekSeconds?: number | null;
      topRight?: React.ReactNode;
    }) => {
      const state = JSON.stringify(mocks.playerState);
      React.useEffect(() => onPlaybackState?.(JSON.parse(state)), [onPlaybackState, state]);
      return (
        <div
          data-testid={`player-${debate.id}`}
          data-active={active}
          data-preload={preload ? 'true' : 'false'}
          data-buffer={buffer ? 'true' : 'false'}
          data-release-media={releaseMedia ? 'true' : 'false'}
          data-hold-full-playback={holdFullPlayback ? 'true' : 'false'}
          data-framed={framed ? 'true' : 'false'}
          data-seek={String(initialSeekSeconds ?? null)}
        >
          {topRight}
          {/* Stands in for the claims chip on the video, now the only way into the claims panel. */}
          <button type="button" onClick={onOpenClaims}>
            Claims on the video
          </button>
        </div>
      );
    },
  };
});

// The footer's own reads and pills are covered by debate-claim-footer.test.tsx. Here it only has
// to place what the feed hands it, and say which claim it was handed.
vi.mock('~/core/debates/use-drawable-debate-claims', () => ({
  useDrawableDebateClaims: () => ({ transcript: { claims: { all: [] } } }),
}));
vi.mock('~/core/hooks/use-media-query', () => ({ useMediaQuery: () => false }));
vi.mock('./debate-claim-footer', () => ({
  // The full-screen viewer's vote overlay (GEO-3973): which claim it votes on.
  ClaimPositions: ({ claim, actions }: { claim: Debate['claim']; actions: React.ReactNode }) => (
    <div data-testid="viewer-positions" data-claim={claim.claim_entity_id}>
      {actions}
    </div>
  ),
  DebateClaimFooter: ({
    claim,
    enabled,
    meta,
    title,
    actions,
    wideActions,
  }: {
    claim: Debate['claim'] | null;
    enabled: boolean;
    meta: React.ReactNode;
    title: React.ReactNode;
    actions: React.ReactNode;
    wideActions?: boolean;
  }) => (
    <div
      data-testid="claim-footer"
      data-claim={claim?.claim_entity_id}
      data-enabled={String(enabled)}
      data-wide-actions={String(wideActions ?? false)}
    >
      {meta}
      {title}
      {actions}
    </div>
  ),
}));
// Stubbed so these tests assert only where the nudge is placed; its bounce/dismiss
// lifecycle is covered by debate-scroll-hint.test.tsx.
vi.mock('./debate-scroll-hint', () => ({
  useDebateScrollHint: (enabled: boolean) => ({ isVisible: enabled, isLeaving: false }),
  scrollHintBounceProps: { className: 'bounce-stub', style: { animationIterationCount: 6 } },
  DebateScrollHint: ({ className }: { className?: string }) => <div data-testid="scroll-hint" className={className} />,
}));

vi.mock('./debate-claims-panel', () => ({
  DebateClaimsPanel: ({ debate }: { debate: Debate }) => <div>Claims panel for {debate.id}</div>,
}));
vi.mock('./share-dialog', () => ({
  DebateShareDialog: () => null,
}));
// Its eligibility rules and dialog are covered by debate-overflow-menu.test.tsx; here it only has to
// land among the card's actions.
vi.mock('./debate-overflow-menu', () => ({
  DebateOverflowMenu: ({ debate, canEditMoments }: { debate: Debate; canEditMoments?: boolean }) => (
    <div data-testid={`overflow-${debate.id}`} data-edit-moments={String(Boolean(canEditMoments))} />
  ),
  useCanRemoveDebate: () => mocks.canRemove,
}));
vi.mock('../moments-editor/hooks', () => ({ useIsMediaAdmin: () => mocks.isMediaAdmin }));
vi.mock('~/partials/comments/entity-comments-panel', () => ({
  EntityCommentsPanel: ({ entityId, spaceId }: { entityId: string; spaceId: string }) => (
    <div data-space={spaceId}>Comments panel for {entityId}</div>
  ),
}));

vi.mock('~/core/hooks/use-comments', () => ({
  useComments: () => ({ comments: [], totalCount: 7, isLoading: false, error: null, refetch: vi.fn() }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  observers = [];
  mocks.debates = [completedDebate('debate-1', 'Debates are useful', '2026-07-02T00:01:10.000Z')];
  mocks.claims = [];
  mocks.processedIds = null;
  mocks.anchorDebate = null;
  mocks.anchorLoading = false;
  mocks.anchorError = null;
  mocks.anchorEnabled = false;
  mocks.listLoading = false;
  mocks.bestOrderIds = [];
  mocks.bestOrderLoading = false;
  mocks.canRemove = false;
  mocks.isMediaAdmin = false;
  mocks.mediaLoading = false;
  mocks.mediaError = false;
  mocks.playerState = { ready: false, playing: false, autoplayBlocked: false, error: false };
  mocks.captured.length = 0;
  mocks.search = '';
  mocks.pathname = '/space/space-1/debate-1';
  mocks.moments = {};
  mocks.spaceListEnabled = true;
  mocks.queued = { debates: [], firstSettled: true, exhausted: false };
  mocks.router = { back: vi.fn(), push: vi.fn() };
  mocks.media = { data: undefined, isError: false };

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly scrollMargin = '0px';
    readonly thresholds = [0.6];
    private readonly record: ObserverRecord;

    constructor(callback: IntersectionObserverCallback) {
      this.record = { callback, elements: new Set(), instance: this };
      observers.push(this.record);
    }

    observe = (element: Element) => this.record.elements.add(element);
    unobserve = (element: Element) => this.record.elements.delete(element);
    disconnect = () => this.record.elements.clear();
    takeRecords = () => [];
  }

  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  vi.stubGlobal(
    'ResizeObserver',
    class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('DebatesBrowseFeed header links', () => {
  it.each([
    { topics: ['Human rights'] },
    { topics: ['Human rights', 'Free speech', 'Civil liberties', 'Rights', 'Press', 'Law'] },
  ])('shows only the space in metadata when the claim has topics: $topics', ({ topics }) => {
    mocks.claims = [
      {
        id: mocks.debates[0].claim.claim_entity_id,
        relations: topics.map((name, index) => ({
          type: { id: TOPICS_PROPERTY_ID },
          toEntity: { id: `topic-${index}`, name },
        })),
      },
    ];
    render(<DebatesBrowseFeed spaceId="space-1" />);

    const footer = screen.getByTestId('claim-footer');
    const spaceLink = within(footer).getByRole('link', { name: 'Fashion' });
    expect(spaceLink).toHaveAttribute('href', '/space/space-1');
    const metadata = spaceLink.parentElement;
    assert(metadata, 'Expected the space link to be inside the metadata row');
    expect(metadata).toHaveTextContent(/^Fashion$/);
    for (const topic of topics) {
      expect(within(footer).queryByText(topic)).not.toBeInTheDocument();
    }
  });

  // Both name something that has a page, and neither was reachable.
  it('links the space chip to the space and the claim title to its entity', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    const heading = screen.getByRole('heading', { name: 'Debates are useful' });
    // Inside the h2, not instead of it: the ref, the line clamp and the overflow measurement all
    // stay on the element they were written for.
    expect(within(heading).getByRole('link', { name: 'Debates are useful' })).toHaveAttribute(
      'href',
      '/space/space-1/claim-entity-debate-1'
    );

    expect(screen.getAllByRole('link', { name: 'Fashion' })[0]).toHaveAttribute('href', '/space/space-1');
  });

  // GEO-3812: one player in the app. A debate tapped in the side panel over this feed plays in its
  // place, and a click on this feed's player takes playback back.
  it('yields to a debate tapped outside the feed, and takes playback back on a click', () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <DebatesBrowseFeed spaceId="space-1" />
      </Provider>
    );
    const player = screen.getByTestId('player-debate-1');
    expect(player).toHaveAttribute('data-active', 'true');

    act(() => store.set(tappedDebateAtom, { debateId: 'other-debate', owner: 'side-panel-card' }));
    expect(player).toHaveAttribute('data-active', 'false');

    fireEvent.click(player);
    expect(store.get(tappedDebateAtom)).toBeNull();
    expect(player).toHaveAttribute('data-active', 'true');
  });

  it('opens the claim in the shared entity panel and replaces the debate panel without restarting the player', () => {
    const store = createStore();
    store.set(debateFeedPanelAtom, 'comments');
    render(
      <Provider store={store}>
        <DebatesBrowseFeed spaceId="space-1" />
      </Provider>
    );
    const player = screen.getByTestId('player-debate-1');
    const link = screen.getByRole('link', { name: 'Debates are useful' });
    expect(link).toHaveAttribute('data-entity-side-panel-opener');

    expect(fireEvent.click(link)).toBe(false);

    expect(store.get(entitySidePanelAtom)).toMatchObject({
      entityId: 'claim-entity-debate-1',
      spaceId: 'space-1',
      openedWithMainViewEditing: false,
      forceRequestedSpace: true,
    });
    expect(store.get(debateFeedPanelAtom)).toBeNull();
    expect(screen.getByTestId('player-debate-1')).toBe(player);
  });

  it('opens and links the claim in its own space rather than the debate listing space', () => {
    mocks.debates[0].claim.space_id = 'claim-space';
    const store = createStore();
    render(
      <Provider store={store}>
        <DebatesBrowseFeed spaceId="listing-space" />
      </Provider>
    );
    const link = screen.getByRole('link', { name: 'Debates are useful' });

    expect(link).toHaveAttribute('href', '/space/claim-space/claim-entity-debate-1');
    fireEvent.click(link);

    expect(store.get(entitySidePanelAtom)).toMatchObject({
      entityId: 'claim-entity-debate-1',
      spaceId: 'claim-space',
      forceRequestedSpace: true,
    });
  });

  it.each([{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }])(
    'preserves native claim link behavior for modified clicks: %j',
    modifiers => {
      const store = createStore();
      render(
        <Provider store={store}>
          <DebatesBrowseFeed spaceId="space-1" />
        </Provider>
      );

      const link = screen.getByRole('link', { name: 'Debates are useful' });
      expect(fireEvent.click(link, modifiers)).toBe(true);
      expect(store.get(entitySidePanelAtom)).toBeNull();
      expect(link).toHaveAttribute('href', '/space/space-1/claim-entity-debate-1');
    }
  );

  // The debate's own page is already in its space: no space line above the claim there, as there is
  // on the space's Debates tab.
  it('leaves the space out above the claim on the debate page', () => {
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" fallback={<div>Entity page</div>} />);
    expect(screen.getByRole('heading', { name: 'Debates are useful' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Fashion' })).not.toBeInTheDocument();
  });

  // Truncation runs parent -> anchor -> text, and an anchor at its default `min-width: auto` would
  // refuse to shrink, overflowing the row instead of ellipsing the name.
  it('keeps the space link shrinkable so the name still truncates', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(screen.getAllByRole('link', { name: 'Fashion' })[0]).toHaveClass('min-w-0');
  });
});

describe('DebatesBrowseFeed layout and scroll nudge', () => {
  it('uses the full-screen responsive layout and design copy', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    const heading = screen.getByRole('heading', { name: 'Debates are useful' });
    expect(screen.queryByRole('button', { name: 'Join a debate' })).not.toBeInTheDocument();
    // The feed carried its own back arrow on mobile because it covers the navbar there. The
    // browser's own back is the way out now, so nothing in the feed should offer a second one.
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    const feedItem = heading.closest('section');
    assert(feedItem, 'Expected the debate heading to be rendered inside a feed item');
    // `pt-5` is the design's 20px gap under the navbar; `md:py-3` overrides it on mobile.
    expect(feedItem).toHaveClass('items-start', 'pt-5', 'md:h-auto', 'md:min-h-full', 'md:py-3');
    // One class per assertion: `not.toHaveClass(a, b)` only fails when *every* class is present,
    // so grouping them lets a regression on any single class slip through.
    expect(feedItem).not.toHaveClass('items-center');
    expect(feedItem).not.toHaveClass('pb-[2.75rem]');
    const player = screen.getByTestId('player-debate-1');
    // GEO-3454: the video and the claim under it are one card, and the card draws the frame.
    // Inside a `display: contents` wrapper that only catches the clicks taking playback back
    // (GEO-3812), so it adds no box to the card's layout.
    const clickCatcher = player.parentElement;
    expect(clickCatcher).toHaveClass('contents');
    const card = clickCatcher?.parentElement;
    assert(card, 'Expected the debate player to be rendered inside the card');
    expect(card).toHaveClass('overflow-hidden', 'rounded-xl', 'border');
    expect(player).toHaveAttribute('data-framed', 'true');
    expect(card).toContainElement(screen.getByTestId('claim-footer'));
    expect(within(card).getByRole('heading', { name: 'Debates are useful' })).toBeInTheDocument();
    const mediaColumn = card.parentElement;
    assert(mediaColumn, 'Expected the card to be rendered inside the media column');
    expect(mediaColumn).toHaveClass(
      'min-w-0',
      'w-[var(--debate-feed-column-width)]',
      // Phones size to the height left under the browser's toolbars too, not just the screen width.
      'md:w-[var(--debate-feed-phone-column-width)]'
    );
    expect(mediaColumn).toHaveStyle({
      '--debate-feed-phone-column-width': 'clamp(240px, calc(83dvh - 219px), calc(100cqw - 2rem))',
    });
    // 16px either side on a phone, not 8.
    expect(feedItem).not.toHaveClass('md:px-2');
    expect(mediaColumn).toHaveStyle({
      '--debate-feed-column-width': `clamp(280px, min(calc(100cqw - 2rem), ${debateCardColumnWidth('82.9dvh - 15.05rem', DEBATE_CARD_WRAPS_BELOW)}), 640px)`,
    });
  });

  // GEO-3454: the debate is judged through its claim now. The footer carries Agree/Disagree on the
  // claim; nothing in the card votes on the debate itself, and the claims count left the row.
  it('votes on the claim, not the debate, and keeps comments and share', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    const footer = screen.getByTestId('claim-footer');
    expect(footer).toHaveAttribute('data-claim', 'claim-entity-debate-1');
    expect(footer).toHaveAttribute('data-enabled', 'true');
    expect(within(footer).getByRole('button', { name: 'Open comments, 7 comments' })).toBeInTheDocument();
    expect(within(footer).getByRole('button', { name: 'Share claim' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Claims \(/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /upvote|downvote/i })).not.toBeInTheDocument();
  });

  it('renders when ResizeObserver is unavailable', () => {
    vi.stubGlobal('ResizeObserver', undefined);

    expect(() => render(<DebatesBrowseFeed spaceId="space-1" />)).not.toThrow();
  });

  /**
   * jsdom has no layout, so the heading's measurements are supplied. The numbers are the ones
   * Chromium reports for the real type scale at 390px: a 24px face on 24px leading, where one
   * rendered line of glyphs is 26px of content inside a 24px box.
   */
  function stubHeadingMetrics({ contentHeight, clampedHeight }: { contentHeight: number; clampedHeight: number }) {
    const isHeading = (el: HTMLElement) => el.tagName === 'H2';
    const scrollHeight = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return isHeading(this) ? contentHeight : 0;
    });
    const clientHeight = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return isHeading(this) ? clampedHeight : 0;
    });
    const original = window.getComputedStyle.bind(window);
    // Proxied rather than spread: a spread `CSSStyleDeclaration` is a plain object, and Testing
    // Library's accessible-name computation calls `getPropertyValue` on whatever this returns.
    const computed = vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string | null) => {
      const style = original(el, pseudo);
      if (!(el instanceof HTMLElement) || !isHeading(el)) return style;
      return new Proxy(style, {
        get(target, property) {
          if (property === 'lineHeight') return '24px';
          const value = Reflect.get(target, property, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    });
    return () => {
      scrollHeight.mockRestore();
      clientHeight.mockRestore();
      computed.mockRestore();
    };
  }

  /**
   * GEO-2756. The title's leading is tighter than its glyphs. Those extra two pixels must not
   * produce a redundant tooltip for a claim that already fits.
   */
  it('offers no expand control for a claim that fits', () => {
    const restore = stubHeadingMetrics({ contentHeight: 26, clampedHeight: 24 });

    try {
      const claim = 'Bitcoin is money';
      mocks.debates = [completedDebate('debate-1', claim, '2026-07-02T00:01:10.000Z')];
      render(<DebatesBrowseFeed spaceId="space-1" />);

      const heading = screen.getByRole('heading', { name: claim });
      expect(heading).toHaveClass('line-clamp-2');
      // No tooltip either: it repeated a title the reader can already see in full.
      expect(heading).not.toHaveAttribute('title');
      expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  it('offers no expand control for a claim that exactly fills the clamp', () => {
    const restore = stubHeadingMetrics({ contentHeight: 50, clampedHeight: 48 });

    try {
      const claim = 'A claim that wraps onto a second line and stops there';
      mocks.debates = [completedDebate('debate-1', claim, '2026-07-02T00:01:10.000Z')];
      render(<DebatesBrowseFeed spaceId="space-1" />);

      expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  // Two lines is what the column's height budget reserves for the claim. A longer one stays
  // clamped and names the whole claim on hover. Clicking opens the entity panel on every size.
  it('keeps long claims clamped without a Show more control and opens the complete claim in the panel', () => {
    const restore = stubHeadingMetrics({ contentHeight: 74, clampedHeight: 48 });

    try {
      const claim = 'A claim long enough to wrap beyond the two lines reserved by the debate header';
      mocks.debates = [completedDebate('debate-1', claim, '2026-07-02T00:01:10.000Z')];
      const store = createStore();
      render(
        <Provider store={store}>
          <DebatesBrowseFeed spaceId="space-1" />
        </Provider>
      );

      const heading = screen.getByRole('heading', { name: claim });
      expect(heading).toHaveClass('line-clamp-2');
      expect(heading).toHaveAttribute('title', claim);

      expect(screen.queryByRole('button', { name: 'Show more' })).not.toBeInTheDocument();
      fireEvent.click(within(heading).getByRole('link', { name: claim }));

      expect(store.get(entitySidePanelAtom)?.entityId).toBe('claim-entity-debate-1');
      expect(heading).not.toHaveClass('md:line-clamp-none');
      expect(screen.queryByRole('button', { name: 'Show less' })).not.toBeInTheDocument();
    } finally {
      restore();
    }
  });

  // The takeover fills the viewport, but a Debate entity page reaches it through a route the app
  // shell reads as an ordinary entity page. Left wrapped in that page's chrome, the document
  // grows taller than the viewport and the feed scrolls up under the sticky navbar.
  it('tells the app shell to drop its page chrome while the feed is on screen', () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <DebatesBrowseFeed spaceId="space-1" />
      </Provider>
    );

    expect(store.get(debateFullscreenActiveAtom)).toBe(true);
  });

  it('leaves the chrome alone when it falls back to the entity page', () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <DebatesBrowseFeed spaceId="space-1" initialDebateId="not-in-this-space" fallback={<div>Entity page</div>} />
      </Provider>
    );

    expect(screen.getByText('Entity page')).toBeInTheDocument();
    // An ordinary entity page renders here and does want the chrome.
    expect(store.get(debateFullscreenActiveAtom)).toBe(false);
  });

  // GEO-2764. `list_space_debates` is `LIMIT 50` with no pagination, so a watchable debate can be
  // past the window and simply absent from the listing. Resolving the anchor from that listing
  // silently rendered the ordinary entity page instead of the feed.
  it('plays an anchor that is past the space listing window', () => {
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    mocks.anchorDebate = completedDebate('debate-99', 'Past the window', '2026-07-01T00:00:00.000Z');
    mocks.processedIds = ['debate-1', 'debate-99'];

    const store = createStore();
    render(
      <Provider store={store}>
        <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-99" fallback={<div>Entity page</div>} />
      </Provider>
    );

    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();
    expect(screen.getByTestId('player-debate-99')).toBeInTheDocument();
    // And it takes over the chrome, which the fallback path deliberately does not.
    expect(store.get(debateFullscreenActiveAtom)).toBe(true);
  });

  // Being navigated to is not a reason to play a debate with no video: the directly-fetched anchor
  // goes through the same media gate as everything in the listing.
  it('still falls back when the fetched anchor has no processed video', () => {
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    mocks.anchorDebate = completedDebate('debate-99', 'Past the window', '2026-07-01T00:00:00.000Z');
    mocks.processedIds = ['debate-1'];

    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-99" fallback={<div>Entity page</div>} />);

    expect(screen.getByText('Entity page')).toBeInTheDocument();
  });

  // Falling back while the direct fetch is still in flight is the bug itself, one race later.
  it('waits for the anchor fetch rather than falling back mid-flight', () => {
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    mocks.anchorDebate = null;
    mocks.anchorLoading = true;

    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-99" fallback={<div>Entity page</div>} />);

    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();
    expect(screen.getByText('Loading debates…')).toBeInTheDocument();
  });

  // GEO-2785. A hidden debate reads as 404 on every by-id route, so the anchor fetch fails with a
  // definitive answer rather than an ambiguous one. That has to fall back to the entity page: the
  // transient-error path below deliberately HOLDS the feed, and holding it for a debate that is
  // deliberately gone would strand the visitor on an error for content we chose to hide.
  it('falls back when the anchor is gone (404), rather than holding on an error', () => {
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    mocks.anchorDebate = null;
    mocks.anchorError = new GeoChatRequestError('404 Not Found', 'debate_not_found', 404);

    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-99" fallback={<div>Entity page</div>} />);

    expect(screen.getByText('Entity page')).toBeInTheDocument();
  });

  // GEO-2785, after removal became a product action. geo-chat's own `debate_not_found` for an id it
  // minted (UUIDv7) means removed, and a removed debate must not fall back to the raw entity page,
  // which carries its video. The server usually catches this first; this is the path for a debate
  // removed after the page rendered, or while the server's check failed open.
  it('shows the removed view, not the entity page, for a removed geo-chat debate', () => {
    const removedId = '01a0448a61d371018434a20fdadf6f97';
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    mocks.anchorError = new GeoChatRequestError('debate was not found', 'debate_not_found', 404);

    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId={removedId}
        fallback={<div>Entity page</div>}
        removedView={<div>Removed view</div>}
      />
    );

    expect(screen.getByText('Removed view')).toBeInTheDocument();
    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();
    expect(screen.queryByTestId('player-debate-1')).not.toBeInTheDocument();
  });

  // Not every 404 is a removal: an id geo-chat never minted, or a 404 with no geo-chat code, keeps
  // the fallback it always had.
  it.each([
    ['an id geo-chat did not mint', 'debate-99', 'debate_not_found'],
    ['a 404 without geo-chat’s code', '01a0448a61d371018434a20fdadf6f97', null],
  ])('keeps the entity page fallback for %s', (_, anchorId, code) => {
    mocks.anchorError = new GeoChatRequestError('404 Not Found', code, 404);

    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId={anchorId}
        fallback={<div>Entity page</div>}
        removedView={<div>Removed view</div>}
      />
    );

    expect(screen.getByText('Entity page')).toBeInTheDocument();
    expect(screen.queryByText('Removed view')).not.toBeInTheDocument();
  });

  it('puts the overflow menu at the end of the card actions, for those who may remove the debate', () => {
    mocks.canRemove = true;
    render(<DebatesBrowseFeed spaceId="space-1" />);

    // The row makes room for the third action, so it wraps under the pills sooner, and the column
    // budgets that wrapped row from the wider edge.
    expect(screen.getByTestId('claim-footer')).toHaveAttribute('data-wide-actions', 'true');
    expect(screen.getByTestId('claim-footer').parentElement?.parentElement).toHaveStyle({
      '--debate-feed-column-width': `clamp(280px, min(calc(100cqw - 2rem), ${debateCardColumnWidth('82.9dvh - 15.05rem', DEBATE_CARD_WIDE_WRAPS_BELOW)}), 640px)`,
    });

    // Once: the desktop rail beside the video, which drew a second one, is gone.
    expect(within(screen.getByTestId('claim-footer')).getAllByTestId('overflow-debate-1')).toHaveLength(1);
    expect(screen.getAllByTestId('overflow-debate-1')).toHaveLength(1);
  });

  // GEO-3671: a media admin gets the "…" for Edit moments, whether or not they may remove the debate.
  it('puts the overflow menu on the card for a media admin, offering Edit moments', () => {
    mocks.isMediaAdmin = true;
    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(screen.getByTestId('claim-footer')).toHaveAttribute('data-wide-actions', 'true');
    expect(screen.getByTestId('overflow-debate-1')).toHaveAttribute('data-edit-moments', 'true');
  });

  // Everyone else gets no "…", and keeps the row at the width comments and share alone need.
  it('draws no overflow menu, and no room for one, for everyone else', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(screen.queryByTestId('overflow-debate-1')).not.toBeInTheDocument();
    expect(screen.getByTestId('claim-footer')).toHaveAttribute('data-wide-actions', 'false');
  });

  // The contrast that makes the case above load-bearing: a transient failure is *unknown*, so it
  // must NOT fall back -- that would misreport a blip as "this debate has no video".
  it('holds the feed on a non-404 anchor error instead of falling back', () => {
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    mocks.anchorDebate = null;
    mocks.anchorError = new GeoChatRequestError('500 Internal Server Error', null, 500);

    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-99" fallback={<div>Entity page</div>} />);

    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();
  });

  // A debate that genuinely is not watchable anywhere still reaches the entity page.
  it('falls back when the anchor cannot be resolved at all', () => {
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    mocks.anchorDebate = null;

    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-99" fallback={<div>Entity page</div>} />);

    expect(screen.getByText('Entity page')).toBeInTheDocument();
  });

  it('nudges only when there is something below to scroll to', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);
    // A lone debate has nothing to scroll to, so promising more would be a lie.
    expect(screen.queryByTestId('scroll-hint')).not.toBeInTheDocument();

    cleanup();
    mocks.debates.push(completedDebate('debate-2', 'Adjacent debate', '2026-07-01T00:01:10.000Z'));
    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(screen.getAllByTestId('scroll-hint')).toHaveLength(1);
  });

  // The media column has no height to spare for a hint in flow, and `100dvh` can overshoot
  // what's actually on screen — so the nudge hangs off the debate out of flow, rather than
  // being pinned to a container edge that may itself sit below the fold.
  it('hangs the nudge off the debate, out of flow and inside the lifting card', () => {
    mocks.debates.push(completedDebate('debate-2', 'Adjacent debate', '2026-07-01T00:01:10.000Z'));
    render(<DebatesBrowseFeed spaceId="space-1" />);

    const hint = screen.getByTestId('scroll-hint');
    expect(hint).toHaveClass('absolute', 'top-full');
    // Inside the card, so it travels with the debate instead of animating separately.
    expect(hint.closest('.bounce-stub')).not.toBeNull();
    expect(hint.closest('section')).toContainElement(screen.getByTestId('player-debate-1'));
  });

  it('lifts the whole landing debate with the nudge, and nothing below it', () => {
    mocks.debates.push(completedDebate('debate-2', 'Adjacent debate', '2026-07-01T00:01:10.000Z'));
    render(<DebatesBrowseFeed spaceId="space-1" />);

    // Title and controls travel with the media, so the card moves as one.
    const card = screen.getByTestId('player-debate-1').closest('.bounce-stub');
    assert(card, 'Expected the landing debate to be wrapped in the bouncing card');
    expect(card).toContainElement(screen.getByRole('heading', { name: 'Debates are useful' }));
    expect(card.querySelectorAll('[aria-label^="Open comments"]').length).toBeGreaterThan(0);

    expect(screen.getByTestId('player-debate-2').closest('.bounce-stub')).toBeNull();
  });

  // An errored anchor holds the feed with nothing painted even though `isLoading` has gone
  // false, so gating the nudge on the debate list alone would float it over an error screen.
  it('keeps the nudge down while an anchored feed is held back', () => {
    mocks.debates = [
      completedDebate('debate-1', 'Newest debate', '2026-07-03T00:01:10.000Z'),
      completedDebate('debate-2', 'Second debate', '2026-07-02T00:01:10.000Z'),
      completedDebate('debate-3', 'Linked debate', '2026-07-01T00:01:10.000Z'),
    ];
    // Two debates read as ready — enough to scroll between — but the anchor's lookup failed.
    mocks.processedIds = ['debate-1', 'debate-2'];
    mocks.mediaError = true;
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-3" />);

    expect(screen.queryByTestId(/^player-/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('scroll-hint')).not.toBeInTheDocument();
  });

  // The per-debate media lookups resolve independently and the list re-sorts on each
  // arrival, so the feed is still rearranging under the viewer while they land.
  it('holds the nudge back until the media lookups have settled', () => {
    mocks.mediaLoading = true;
    mocks.debates.push(completedDebate('debate-2', 'Adjacent debate', '2026-07-01T00:01:10.000Z'));
    render(<DebatesBrowseFeed spaceId="space-1" />);
    expect(screen.queryByTestId('scroll-hint')).not.toBeInTheDocument();

    cleanup();
    mocks.mediaLoading = false;
    render(<DebatesBrowseFeed spaceId="space-1" />);
    expect(screen.getAllByTestId('scroll-hint')).toHaveLength(1);
  });
});

describe('DebatesBrowseFeed comments', () => {
  it('shows the comment count and opens the comments panel for the clicked debate', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    const commentButtons = screen.getAllByRole('button', { name: /^Open comments/ });
    expect(commentButtons.length).toBeGreaterThan(0);
    // The app's circle says the count to a screen reader rather than on screen (GEO-3833).
    expect(commentButtons[0]).toHaveAccessibleName('Open comments, 7 comments');

    fireEvent.click(commentButtons[0]);
    expect(screen.getByText('Comments panel for debate-1')).toBeInTheDocument();
  });

  it('closes the claims panel when comments open, and vice versa', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    fireEvent.click(screen.getAllByRole('button', { name: /^Open comments/ })[0]);
    expect(screen.getByText('Comments panel for debate-1')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: 'Claims on the video' })[0]);
    expect(screen.getByText('Claims panel for debate-1')).toBeInTheDocument();
    expect(screen.queryByText('Comments panel for debate-1')).not.toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /^Open comments/ })[0]);
    expect(screen.getByText('Comments panel for debate-1')).toBeInTheDocument();
    expect(screen.queryByText(/^Claims panel for/)).not.toBeInTheDocument();
  });
});

// The panels describe the debate on screen, so scrolling the feed under an open
// panel has to bring the panel along — otherwise you're reading one debate's
// video beside another's comments.
describe('DebatesBrowseFeed panels follow the scrolled-to debate', () => {
  beforeEach(() => {
    mocks.debates.push(completedDebate('debate-2', 'Adjacent debate', '2026-07-01T00:01:10.000Z'));
  });

  it('moves the comments panel to the next debate on scroll', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);
    fireEvent.click(screen.getAllByRole('button', { name: /^Open comments/ })[0]);
    expect(screen.getByText('Comments panel for debate-1')).toBeInTheDocument();

    activateDebate('Adjacent debate');

    expect(screen.getByText('Comments panel for debate-2')).toBeInTheDocument();
    expect(screen.queryByText('Comments panel for debate-1')).not.toBeInTheDocument();
  });

  it('moves the claims panel to the next debate on scroll', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Claims on the video' })[0]);
    expect(screen.getByText('Claims panel for debate-1')).toBeInTheDocument();

    activateDebate('Adjacent debate');

    expect(screen.getByText('Claims panel for debate-2')).toBeInTheDocument();
  });

  // A debate's bar is clickable from the moment any of it is on screen, but the
  // scroll observer only activates it at 60% — so mid-scroll a press would
  // otherwise open the panel on the debate being scrolled away from.
  it('opens the panel for the pressed debate even before the scroll observer activates it', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);
    // debate-1 is active; debate-2 has not crossed the activation threshold.
    const adjacent = screen.getByRole('heading', { name: 'Adjacent debate' }).closest('section');
    assert(adjacent, 'Expected a section for the adjacent debate');

    fireEvent.click(within(adjacent).getAllByRole('button', { name: /^Open comments/ })[0]);

    expect(screen.getByText('Comments panel for debate-2')).toBeInTheDocument();
    expect(screen.queryByText('Comments panel for debate-1')).not.toBeInTheDocument();
  });

  it('leaves a closed panel closed while scrolling', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    activateDebate('Adjacent debate');

    expect(screen.queryByText(/^Comments panel for/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Claims panel for/)).not.toBeInTheDocument();
  });
});

describe('DebatesBrowseFeed deep-link anchoring', () => {
  it('starts the feed on the linked debate, hoisted first and active', () => {
    mocks.debates = [
      completedDebate('debate-1', 'Newest debate', '2026-07-03T00:01:10.000Z'),
      completedDebate('debate-2', 'Linked debate', '2026-07-01T00:01:10.000Z'),
    ];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" />);

    const players = screen.getAllByTestId(/^player-/);
    expect(players[0]).toHaveAttribute('data-testid', 'player-debate-2');
    expect(players[0]).toHaveAttribute('data-active', 'true');
    expect(screen.getByTestId('player-debate-1')).toHaveAttribute('data-active', 'false');
  });

  it('holds an anchored feed until the linked debate itself reads as ready', () => {
    mocks.debates = [
      completedDebate('debate-1', 'Newest debate', '2026-07-03T00:01:10.000Z'),
      completedDebate('debate-2', 'Linked debate', '2026-07-01T00:01:10.000Z'),
    ];
    // The newest debate's readiness resolved first; the anchor's lookup is still in flight.
    mocks.processedIds = ['debate-1'];
    mocks.mediaLoading = true;
    const view = render(
      <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" fallback={<div>Entity page</div>} />
    );

    // No partial paint: rendering debate-1 now would land the viewer on the
    // wrong video and reorder once the anchor arrives.
    expect(screen.getByText('Loading debates…')).toBeInTheDocument();
    expect(screen.queryByTestId('player-debate-1')).not.toBeInTheDocument();
    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();

    mocks.processedIds = ['debate-1', 'debate-2'];
    mocks.mediaLoading = false;
    view.rerender(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" fallback={<div>Entity page</div>} />);

    const players = screen.getAllByTestId(/^player-/);
    expect(players[0]).toHaveAttribute('data-testid', 'player-debate-2');
    expect(players[0]).toHaveAttribute('data-active', 'true');
  });

  it('shows the readiness error instead of falling back when the anchor lookup failed', () => {
    mocks.debates = [
      completedDebate('debate-1', 'Newest debate', '2026-07-03T00:01:10.000Z'),
      completedDebate('debate-2', 'Linked debate', '2026-07-01T00:01:10.000Z'),
    ];
    // Lookups settled, but the anchor's failed — its absence is unknown, not definitive.
    mocks.processedIds = ['debate-1'];
    mocks.mediaError = true;
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" fallback={<div>Entity page</div>} />);

    expect(
      screen.getByText('Could not check which debates are ready to watch. Try again shortly.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();
    // Painting the resolved sibling would land the viewer on the wrong video.
    expect(screen.queryByTestId('player-debate-1')).not.toBeInTheDocument();
  });

  it('falls back to the entity page once loading settles without the anchor', () => {
    mocks.debates = [completedDebate('debate-1', 'Newest debate', '2026-07-03T00:01:10.000Z')];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-9" fallback={<div>Entity page</div>} />);

    expect(screen.getByText('Entity page')).toBeInTheDocument();
    expect(screen.queryByTestId('player-debate-1')).not.toBeInTheDocument();
  });
});

const older = '2026-07-01T00:00:00.000Z';
const newer = '2026-07-05T00:00:00.000Z';

/** The feed's claim titles, top to bottom. */
function headings() {
  return screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent);
}

function activateDebate(claim: string) {
  const section = screen.getByRole('heading', { name: claim }).closest('section');
  if (!section) throw new Error(`Could not find debate section for ${claim}`);
  const observer = observers.find(record => record.elements.has(section));
  if (!observer) throw new Error(`Could not find observer for ${claim}`);
  act(() => {
    observer.callback(
      [
        {
          target: section,
          isIntersecting: true,
          intersectionRatio: 0.6,
        } as unknown as IntersectionObserverEntry,
      ],
      observer.instance
    );
  });
}

function completedDebate(id: string, claim: string, completedAt: string): Debate {
  return {
    id,
    claim: {
      id: `claim-${id}`,
      space_id: 'space-1',
      claim_entity_id: `claim-entity-${id}`,
      claim,
      description: null,
    },
    status: 'complete',
    response_kind: null,
    room_name: id,
    first_participant_slot: 1,
    current_turn_index: 1,
    current_speaker_slot: null,
    connecting_started_at: null,
    connecting_deadline_at: null,
    turn_started_at: null,
    turn_ends_at: null,
    preflight_ends_at: null,
    turn_format_id: 'standard',
    turn_durations_ms: [30_000, 30_000],
    created_at: completedAt,
    started_at: completedAt,
    completed_at: completedAt,
    participants: [],
    recordings: [1, 2].map(slot => ({
      id: `${id}-recording-${slot}`,
      participant_slot: slot as 1 | 2,
      position: slot === 1,
      position_label: slot === 1 ? 'Yes' : 'No',
      user_id: `${id}-user-${slot}`,
      object_key: `${id}-recording-${slot}.webm`,
      filename: `${id}-recording-${slot}.webm`,
      source: 'local' as const,
      content_type: 'video/webm',
      started_at_ms: 0,
      ended_at_ms: 60_000,
      duration_seconds: 60,
      byte_size: 1,
      width: 640,
      height: 480,
      framerate: 30,
      video_bits_per_second: 500_000,
    })),
    recording_error: null,
    cancellation_reason: null,
    recording_cancelled_at: null,
    recording_cancelled_by: null,
  };
}

describe('DebatesBrowseFeed — the linked debate does not wait for the rest of the feed (GEO-3604)', () => {
  const linked = () => completedDebate('debate-2', 'Linked debate', '2026-07-01T00:01:10.000Z');
  const others = () => [
    completedDebate('debate-1', 'Newest debate', '2026-07-03T00:01:10.000Z'),
    completedDebate('debate-3', 'Older debate', '2026-06-30T00:01:10.000Z'),
  ];

  it('asks for the linked debate while the listing is still loading', () => {
    mocks.listLoading = true;
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" />);
    expect(mocks.anchorEnabled).toBe(true);
  });

  it('stops asking once the listing has it', () => {
    mocks.debates = [linked(), ...others()];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" />);
    expect(mocks.anchorEnabled).toBe(false);
  });

  it('shows the linked debate from its own row before the listing, ranking and other readiness land', () => {
    mocks.listLoading = true;
    mocks.bestOrderLoading = true;
    mocks.mediaLoading = true;
    mocks.anchorDebate = linked();
    mocks.processedIds = ['debate-2'];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" fallback={<div>Entity page</div>} />);

    const players = screen.getAllByTestId(/^player-/);
    expect(players).toHaveLength(1);
    expect(players[0]).toHaveAttribute('data-testid', 'player-debate-2');
    expect(players[0]).toHaveAttribute('data-active', 'true');
    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();
  });

  it('still waits while the linked debate’s own readiness is unknown', () => {
    mocks.listLoading = true;
    mocks.mediaLoading = true;
    mocks.anchorDebate = linked();
    mocks.processedIds = [];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" fallback={<div>Entity page</div>} />);

    expect(screen.getByText('Loading debates…')).toBeInTheDocument();
    expect(screen.queryByText('Entity page')).not.toBeInTheDocument();
  });

  it('adds the rest below it once, in ranked order, when everything has settled', () => {
    mocks.debates = [linked(), ...others()];
    mocks.anchorDebate = linked();
    mocks.processedIds = ['debate-2', 'debate-1'];
    mocks.mediaLoading = true;
    mocks.bestOrderIds = ['debate-3', 'debate-1'];
    // A fresh element each time: re-rendering the same one lets React skip the feed.
    const feed = () => <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" />;
    const view = render(feed());

    // debate-1's readiness is in, but the rest waits until it all is.
    expect(screen.getAllByTestId(/^player-/).map(el => el.dataset.testid)).toEqual(['player-debate-2']);

    mocks.processedIds = null;
    mocks.mediaLoading = false;
    view.rerender(feed());
    expect(screen.getAllByTestId(/^player-/).map(el => el.dataset.testid)).toEqual([
      'player-debate-2',
      'player-debate-3',
      'player-debate-1',
    ]);

    // A later lookup going pending again does not take the rest away.
    mocks.mediaLoading = true;
    view.rerender(feed());
    expect(screen.getAllByTestId(/^player-/)).toHaveLength(3);
  });
});

describe('DebatesBrowseFeed — the next cards wait for the linked debate to start (GEO-3604)', () => {
  beforeEach(() => {
    mocks.debates = [
      completedDebate('debate-1', 'Linked debate', '2026-07-03T00:01:10.000Z'),
      completedDebate('debate-2', 'Next debate', '2026-07-02T00:01:10.000Z'),
      completedDebate('debate-3', 'After that', '2026-07-01T00:01:10.000Z'),
    ];
  });
  const preloads = () => ['debate-2', 'debate-3'].map(id => screen.getByTestId(`player-${id}`).dataset.preload);
  const buffers = () => screen.getByTestId('player-debate-2').dataset.buffer;
  const page = () => <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" />;

  it('holds them until the linked debate plays', () => {
    const view = render(page());
    expect(preloads()).toEqual(['false', 'false']);
    expect(buffers()).toBe('false');

    mocks.playerState = { ready: true, playing: true, autoplayBlocked: false, error: false };
    view.rerender(page());
    expect(preloads()).toEqual(['true', 'true']);
    expect(buffers()).toBe('true');
  });

  it('lets them go when autoplay is refused, or the linked debate fails', () => {
    mocks.playerState = { ready: true, playing: false, autoplayBlocked: true, error: false };
    render(page());
    expect(preloads()).toEqual(['true', 'true']);
    cleanup();

    mocks.playerState = { ready: false, playing: false, autoplayBlocked: false, error: true };
    render(page());
    expect(preloads()).toEqual(['true', 'true']);
  });

  it('lets them go after the backstop if the linked debate never reports', () => {
    render(page());
    expect(preloads()).toEqual(['false', 'false']);
    act(() => vi.advanceTimersByTime(8_000));
    expect(preloads()).toEqual(['true', 'true']);
  });

  it('does not hold the Debates tab', () => {
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" surface="debates-tab" />);
    expect(preloads()).toEqual(['true', 'true']);
  });
});

describe('DebatesBrowseFeed ordering', () => {
  // What plays after the debate you opened is what the explore page's "Best" sort would have
  // shown you, rather than simply the most recent thing in the space.
  it('follows the Best ranking rather than recency', () => {
    mocks.debates = [
      completedDebate('debate-old', 'Ranked first', older),
      completedDebate('debate-new', 'Ranked second', newer),
    ];
    mocks.bestOrderIds = ['debate-old', 'debate-new'];

    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(headings()).toEqual(['Ranked first', 'Ranked second']);
  });

  it('falls back to recency when the ranking covers nothing', () => {
    mocks.debates = [completedDebate('debate-old', 'Older', older), completedDebate('debate-new', 'Newer', newer)];
    mocks.bestOrderIds = [];

    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(headings()).toEqual(['Newer', 'Older']);
  });

  // The ranking only covers published, named debates. Anything it misses still plays — after the
  // ranked ones, in the order the feed used before.
  it('plays unranked debates after the ranked ones, newest first', () => {
    mocks.debates = [
      completedDebate('debate-unranked-old', 'Unranked older', older),
      completedDebate('debate-ranked', 'Ranked', older),
      completedDebate('debate-unranked-new', 'Unranked newer', newer),
    ];
    mocks.bestOrderIds = ['debate-ranked'];

    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(headings()).toEqual(['Ranked', 'Unranked newer', 'Unranked older']);
  });

  // Opening a debate still lands you on it; the ranking decides what follows, not what leads.
  it('keeps the debate you opened first and ranks the rest behind it', () => {
    mocks.debates = [
      completedDebate('debate-top', 'Ranked first', older),
      completedDebate('debate-mid', 'Ranked second', newer),
      completedDebate('debate-anchor', 'Opened', older),
    ];
    mocks.bestOrderIds = ['debate-top', 'debate-mid', 'debate-anchor'];

    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-anchor" />);

    expect(headings()).toEqual(['Opened', 'Ranked first', 'Ranked second']);
  });

  // Painting in recency order and then resequencing would move the next debate out from under
  // someone who had already started scrolling.
  it('waits for the ranking before drawing the feed', () => {
    mocks.debates = [completedDebate('debate-1', 'Debates are useful', older)];
    mocks.bestOrderLoading = true;

    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(screen.queryByRole('heading', { name: 'Debates are useful' })).not.toBeInTheDocument();
  });
});

describe('DebatesBrowseFeed — holding full recordings until the viewer starts one', () => {
  const held = (id: string) => screen.getByTestId(`player-${id}`).getAttribute('data-hold-full-playback');

  beforeEach(() => {
    mocks.debates = [
      completedDebate('debate-1', 'First claim', '2026-07-02T00:01:10.000Z'),
      completedDebate('debate-2', 'Second claim', '2026-07-02T00:02:10.000Z'),
    ];
  });

  it('holds every card in the feed', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(held('debate-1')).toBe('true');
    expect(held('debate-2')).toBe('true');
  });

  // A link to one debate is the viewer asking for that debate, so it plays as it always has.
  it('plays the debate a link opened, and holds the rest of the feed', () => {
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" fallback={<div>Entity page</div>} />);

    expect(held('debate-2')).toBe('false');
    expect(held('debate-1')).toBe('true');
  });
});

// Each debate needs two signed recording URLs, and until they land the player shows a
// "Loading…" placeholder instead of a <video>. Fetching them only once a card is active is
// what makes arriving at a debate feel glitchy (GEO-2895) — so the NEXT one preloads.
describe('DebatesBrowseFeed — preloading the next debate (GEO-2895)', () => {
  beforeEach(() => {
    mocks.debates = [
      completedDebate('debate-1', 'First claim', '2026-07-02T00:01:10.000Z'),
      completedDebate('debate-2', 'Second claim', '2026-07-02T00:02:10.000Z'),
      completedDebate('debate-3', 'Third claim', '2026-07-02T00:03:10.000Z'),
    ];
  });

  // Asserted relationally rather than by debate id: the feed renders in ranked order
  // (useDebatesBestOrder), so which debate lands first is not this test's business.
  function playersInRenderOrder() {
    return screen.getAllByTestId(/^player-/).map(el => ({
      id: el.getAttribute('data-testid'),
      active: el.getAttribute('data-active') === 'true',
      preload: el.getAttribute('data-preload') === 'true',
      buffer: el.getAttribute('data-buffer') === 'true',
      releaseMedia: el.getAttribute('data-release-media') === 'true',
    }));
  }

  // Cards stay mounted as the viewer scrolls, so only one behind through the preload window ahead
  // may hold loaded media (GEO-3067).
  it('releases media outside one behind to the preload window ahead', () => {
    mocks.debates = [
      ...mocks.debates,
      completedDebate('debate-4', 'Fourth claim', '2026-07-02T00:04:10.000Z'),
      completedDebate('debate-5', 'Fifth claim', '2026-07-02T00:05:10.000Z'),
      completedDebate('debate-6', 'Sixth claim', '2026-07-02T00:06:10.000Z'),
    ];
    render(<DebatesBrowseFeed spaceId="space-1" />);
    const players = playersInRenderOrder();
    const activeIndex = players.findIndex(p => p.active);

    expect(activeIndex).toBeGreaterThanOrEqual(0);
    players.forEach((p, i) => {
      expect(p.releaseMedia).toBe(i < activeIndex - 1 || i > activeIndex + 2);
      // Nothing the feed preloads is ever released.
      if (p.preload || p.active) expect(p.releaseMedia).toBe(false);
    });
    expect(players.some(p => p.releaseMedia)).toBe(true);
  });

  // GEO-2965 widened this from one ahead to two. The active card now holds until both of its
  // recordings can play, so a card reached cold waits; a quick double swipe is how a viewer lands on
  // one. Only the very next card buffers, because buffering is what costs bandwidth.
  it('opens the two debates after the active one, and buffers only the next', () => {
    mocks.debates = [...mocks.debates, completedDebate('debate-4', 'Fourth claim', '2026-07-02T00:04:10.000Z')];
    render(<DebatesBrowseFeed spaceId="space-1" />);
    const players = playersInRenderOrder();
    const activeIndex = players.findIndex(p => p.active);

    expect(activeIndex).toBeGreaterThanOrEqual(0);
    expect(players.length).toBeGreaterThan(activeIndex + 3);
    expect(players[activeIndex + 1]).toMatchObject({ preload: true, buffer: true });
    expect(players[activeIndex + 2]).toMatchObject({ preload: true, buffer: false });

    // Everything else loads nothing: not the active one (already loading because it is active),
    // and nothing three or more ahead — a vertical one-at-a-time feed would otherwise fetch
    // recordings most viewers never reach.
    players.forEach((p, i) => {
      if (i !== activeIndex + 1 && i !== activeIndex + 2) expect(p).toMatchObject({ preload: false, buffer: false });
    });
  });

  it('preloading never makes a card active — it loads without autoplaying off-screen', () => {
    render(<DebatesBrowseFeed spaceId="space-1" />);
    const players = playersInRenderOrder();

    expect(players.filter(p => p.active)).toHaveLength(1);
    for (const p of players) {
      if (p.preload) expect(p.active).toBe(false);
    }
  });
});

describe('DebatesBrowseFeed visit outcome (GEO-3074)', () => {
  const outcomes = () =>
    mocks.captured.filter(call => call.event === 'debate_page_outcome').map(call => call.properties);

  it('records a play of the linked debate once, and nothing more on leaving', () => {
    mocks.playerState = { ready: true, playing: true, autoplayBlocked: false, error: false };
    const view = render(
      <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" fallback={<div>Entity page</div>} />
    );
    view.unmount();

    expect(outcomes()).toEqual([expect.objectContaining({ debate_id: 'debate-1', outcome: 'played' })]);
  });

  it('records a refused autoplay when the visitor leaves the page', () => {
    mocks.playerState = { ready: true, playing: false, autoplayBlocked: true, error: false };
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" fallback={<div>Entity page</div>} />);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });

    expect(outcomes()).toEqual([
      expect.objectContaining({ outcome: 'not_played', reason: 'autoplay_blocked', left_via: 'pagehide' }),
    ]);
  });

  it('names the lookup that was still loading', () => {
    mocks.mediaLoading = true;
    mocks.processedIds = [];
    const view = render(
      <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" fallback={<div>Entity page</div>} />
    );
    view.unmount();

    expect(outcomes()).toEqual([
      expect.objectContaining({ reason: 'loading', detail: 'media_readiness', shown_ms: null }),
    ]);
  });

  it.each([
    [
      'gone (404)',
      () => (mocks.anchorError = new GeoChatRequestError('404 Not Found', 'debate_not_found', 404)),
      'not_found',
    ],
    ['listed without a processed video', () => (mocks.processedIds = []), 'not_processed'],
  ])('records a fallback for a debate that is %s', (_, arrange, detail) => {
    mocks.debates = [completedDebate('debate-1', 'In the window', '2026-07-02T00:01:10.000Z')];
    const anchorId = detail === 'not_found' ? 'debate-99' : 'debate-1';
    arrange();
    const view = render(
      <DebatesBrowseFeed spaceId="space-1" initialDebateId={anchorId} fallback={<div>Entity page</div>} />
    );
    expect(screen.getByText('Entity page')).toBeInTheDocument();
    view.unmount();

    expect(outcomes()).toEqual([expect.objectContaining({ reason: 'unavailable', detail })]);
  });

  it('records a removed debate as unavailable with the removed detail', () => {
    mocks.anchorError = new GeoChatRequestError('debate was not found', 'debate_not_found', 404);
    const view = render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="01a0448a61d371018434a20fdadf6f97"
        fallback={<div>Entity page</div>}
        removedView={<div>Removed view</div>}
      />
    );
    view.unmount();

    expect(outcomes()).toEqual([expect.objectContaining({ reason: 'unavailable', detail: 'removed' })]);
  });

  it('records nothing on the Debates tab, which is not a visit to one debate', () => {
    const view = render(<DebatesBrowseFeed spaceId="space-1" />);
    view.unmount();

    expect(outcomes()).toEqual([]);
  });
});

// A short-video feed's address bar names what is on screen, so reloading, copying it or coming Back
// lands on that debate rather than on whichever one the feed was opened at.
describe('DebatesBrowseFeed — the URL follows the debate on screen', () => {
  beforeEach(() => {
    mocks.debates = [
      completedDebate('debate-1', 'Opened debate', newer),
      completedDebate('debate-2', 'Next debate', older),
    ];
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  function currentUrl() {
    return `${window.location.pathname}${window.location.search}`;
  }

  it("rewrites a debate page's path to the debate scrolled to, dropping the opened one's timecode", () => {
    window.history.replaceState(null, '', '/space/space-1/debate-1?t=30');
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" surface="debate-page" />);

    // Still on the debate the link named: its `?t=` has not been read yet when the media is cold.
    expect(currentUrl()).toBe('/space/space-1/debate-1?t=30');

    activateDebate('Next debate');
    expect(currentUrl()).toBe('/space/space-1/debate2');

    activateDebate('Opened debate');
    expect(currentUrl()).toBe('/space/space-1/debate1');
  });

  it('names the debate on screen in `?debate=` on the Debates tab, leaving the path alone', () => {
    window.history.replaceState(null, '', '/space/space-1/debates');
    render(<DebatesBrowseFeed spaceId="space-1" surface="debates-tab" />);

    expect(currentUrl()).toBe('/space/space-1/debates?debate=debate1');

    activateDebate('Next debate');
    expect(currentUrl()).toBe('/space/space-1/debates?debate=debate2');
  });

  it('leaves the URL alone when the feed falls back to the entity page', () => {
    window.history.replaceState(null, '', '/space/space-1/debate-missing');
    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="debate-missing"
        surface="debate-page"
        fallback={<div>Entity page</div>}
      />
    );

    expect(screen.getByText('Entity page')).toBeInTheDocument();
    expect(currentUrl()).toBe('/space/space-1/debate-missing');
  });
});

// The feed is a mandatory snap container, and a browser keeps it snapped to the element it was on:
// a debate inserted above the one on screen drags the scroll position down with it.
describe('DebatesBrowseFeed — nothing is inserted above what the viewer has reached', () => {
  const at = (day: number) => `2026-07-${String(day).padStart(2, '0')}T00:00:00.000Z`;

  it('keeps the reached debates and the preloading ones in place when a better-ranked debate arrives', () => {
    mocks.debates = ['a', 'b', 'c', 'd', 'e'].map((id, index) => completedDebate(id, `Debate ${id}`, at(10 - index)));
    mocks.bestOrderIds = ['a', 'b', 'c', 'd', 'e'];
    const view = render(<DebatesBrowseFeed spaceId="space-1" />);

    mocks.debates = [completedDebate('z', 'Debate z', at(20)), ...mocks.debates];
    mocks.bestOrderIds = ['z', 'a', 'b', 'c', 'd', 'e'];
    view.rerender(<DebatesBrowseFeed spaceId="space-1" />);

    // The active debate and the two preloading after it hold; below them the ranking still applies.
    expect(headings()).toEqual(['Debate a', 'Debate b', 'Debate c', 'Debate z', 'Debate d']);
  });

  it('extends the pinned run as the viewer moves down', () => {
    mocks.debates = ['a', 'b', 'c', 'd', 'e'].map((id, index) => completedDebate(id, `Debate ${id}`, at(10 - index)));
    mocks.bestOrderIds = ['a', 'b', 'c', 'd', 'e'];
    const view = render(<DebatesBrowseFeed spaceId="space-1" />);
    activateDebate('Debate b');

    mocks.debates = [completedDebate('z', 'Debate z', at(20)), ...mocks.debates];
    mocks.bestOrderIds = ['z', 'a', 'b', 'c', 'd', 'e'];
    view.rerender(<DebatesBrowseFeed spaceId="space-1" />);

    expect(headings()).toEqual(['Debate a', 'Debate b', 'Debate c', 'Debate d', 'Debate z']);
  });

  // A debate that drops out of the listing must stop counting towards the pinned run, or the run
  // stalls short of the cards it was meant to hold and the drift comes back.
  it('re-pins the card that takes the place of a pinned debate that left the listing', () => {
    mocks.debates = ['a', 'b', 'c', 'd', 'e'].map((id, index) => completedDebate(id, `Debate ${id}`, at(10 - index)));
    mocks.bestOrderIds = ['a', 'b', 'c', 'd', 'e'];
    const view = render(<DebatesBrowseFeed spaceId="space-1" />);

    mocks.debates = mocks.debates.filter(debate => debate.id !== 'b');
    mocks.bestOrderIds = ['a', 'c', 'd', 'e'];
    view.rerender(<DebatesBrowseFeed spaceId="space-1" />);

    mocks.debates = [completedDebate('z', 'Debate z', at(20)), ...mocks.debates];
    mocks.bestOrderIds = ['z', 'a', 'c', 'd', 'e'];
    view.rerender(<DebatesBrowseFeed spaceId="space-1" />);

    expect(headings()).toEqual(['Debate a', 'Debate c', 'Debate d', 'Debate z', 'Debate e']);
  });

  // Painting whichever debates' readiness came back first, then ranking the rest in above them, is
  // exactly the drift above — on a slow connection the feed ended up a dozen cards down.
  it('holds an unanchored feed until every readiness lookup has settled', () => {
    mocks.debates = [completedDebate('a', 'Debate a', at(10)), completedDebate('b', 'Debate b', at(9))];
    mocks.bestOrderIds = ['a', 'b'];
    mocks.processedIds = ['b'];
    mocks.mediaLoading = true;
    const view = render(<DebatesBrowseFeed spaceId="space-1" />);

    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument();

    mocks.processedIds = ['a', 'b'];
    mocks.mediaLoading = false;
    view.rerender(<DebatesBrowseFeed spaceId="space-1" />);
    expect(headings()).toEqual(['Debate a', 'Debate b']);

    // A later lookup — a refetch that brought a new debate — must not blank a feed being watched.
    mocks.mediaLoading = true;
    view.rerender(<DebatesBrowseFeed spaceId="space-1" />);
    expect(headings()).toEqual(['Debate a', 'Debate b']);
  });
});

// GEO-3381: the reply email's Reply on a debate links here with `?modal=comments`.
describe('DebatesBrowseFeed comments deep link', () => {
  beforeEach(() => {
    // jsdom has no `scrollingElement`; a browser in standards mode reports the root element.
    Object.defineProperty(document, 'scrollingElement', { configurable: true, get: () => document.documentElement });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'scrollingElement');
    document.documentElement.scrollTop = 0;
  });

  it('opens the debate it landed on with its comments, and clears the trigger', () => {
    mocks.search = 'modal=comments&ref_email=reply';
    const replaceState = vi.spyOn(window.history, 'replaceState');
    render(
      <Provider store={createStore()}>
        <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" />
      </Provider>
    );

    expect(screen.getByText('Comments panel for debate-1')).toBeInTheDocument();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/space/space-1/debate-1?ref_email=reply');
  });

  it('waits for the linked debate before opening its comments', () => {
    mocks.search = 'modal=comments&ref_email=reply';
    // The linked debate's readiness lookup is still in flight.
    mocks.processedIds = [];
    mocks.mediaLoading = true;
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const feed = () => (
      <Provider store={createStore()}>
        <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" fallback={<div>Entity page</div>} />
      </Provider>
    );
    const view = render(feed());

    // Still resolving: the trigger is kept, so it can fire once the debate is on screen.
    expect(screen.queryByText(/Comments panel for/)).not.toBeInTheDocument();
    expect(replaceState).not.toHaveBeenCalledWith(null, '', '/space/space-1/debate-1?ref_email=reply');

    mocks.processedIds = ['debate-1'];
    mocks.mediaLoading = false;
    view.rerender(feed());
    expect(screen.getByText('Comments panel for debate-1')).toBeInTheDocument();
    expect(replaceState).toHaveBeenCalledWith(null, '', '/space/space-1/debate-1?ref_email=reply');
  });

  // A debate the feed can't play shows its entity page, with the comments inline.
  it('scrolls to the inline comments on the fallback entity page, and keeps them in view as it fills in', async () => {
    mocks.search = 'modal=comments&ref_email=reply';
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const page = document.documentElement;
    page.scrollTop = 0;
    // jsdom does no layout: the section reports where it sits on the page, less the scroll.
    let offset = 600;
    render(
      <Provider store={createStore()}>
        <DebatesBrowseFeed
          spaceId="space-1"
          initialDebateId="not-in-this-space"
          fallback={
            <div
              id="entity-comments"
              ref={el => {
                if (el) el.getBoundingClientRect = () => ({ top: offset - page.scrollTop }) as DOMRect;
              }}
            />
          }
        />
      </Provider>
    );

    expect(page.scrollTop).toBe(600);
    expect(replaceState).toHaveBeenCalledWith(null, '', '/space/space-1/debate-1?ref_email=reply');

    // The backlinks above the section load and push it down.
    offset = 900;
    const backlinks = document.createElement('div');
    await act(async () => {
      document.body.prepend(backlinks);
      await Promise.resolve();
    });
    backlinks.remove();

    expect(page.scrollTop).toBe(900);
  });

  // The space's debates tab, linked without a debate: the feed writes the one it opens on into the
  // URL, and clearing the trigger must not write it back out.
  it('keeps the debate it opened on in the URL when it clears the trigger on the debates tab', () => {
    mocks.pathname = '/space/space-1/debates';
    mocks.search = 'modal=comments&ref_email=reply';
    window.history.replaceState(null, '', '/space/space-1/debates?modal=comments&ref_email=reply');
    render(
      <Provider store={createStore()}>
        <DebatesBrowseFeed spaceId="space-1" />
      </Provider>
    );

    expect(screen.getByText('Comments panel for debate-1')).toBeInTheDocument();
    const params = new URLSearchParams(window.location.search);
    expect(params.get('debate')).not.toBeNull();
    expect(params.get('modal')).toBeNull();
    expect(params.get('ref_email')).toBe('reply');
  });

  it('scrolls to the inline comments again when the link arrives again on the same page', () => {
    mocks.search = 'modal=comments';
    const page = document.documentElement;
    page.scrollTop = 0;
    const feed = () => (
      <Provider store={createStore()}>
        <DebatesBrowseFeed
          spaceId="space-1"
          initialDebateId="not-in-this-space"
          fallback={
            <div
              id="entity-comments"
              ref={el => {
                if (el) el.getBoundingClientRect = () => ({ top: 600 - page.scrollTop }) as DOMRect;
              }}
            />
          }
        />
      </Provider>
    );
    const view = render(feed());
    expect(page.scrollTop).toBe(600);

    // The reader scrolls away, which lets the first hold go.
    act(() => {
      page.dispatchEvent(new Event('wheel'));
    });
    page.scrollTop = 0;

    // The trigger is cleared, then the same link is followed again without a remount.
    mocks.search = '';
    view.rerender(feed());
    mocks.search = 'modal=comments';
    view.rerender(feed());

    expect(page.scrollTop).toBe(600);
  });

  it('leaves the comments closed without it', () => {
    render(
      <Provider store={createStore()}>
        <DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" />
      </Provider>
    );

    expect(screen.queryByText(/Comments panel for/)).not.toBeInTheDocument();
  });
});

// GEO-3833: the same Moments / Full debate button as an Explore card, on every card of the feed.
describe('DebatesBrowseFeed — moments or the full debate', () => {
  const READY = { status: 'ready' as const, moments: [{ id: 'clip-0' }, { id: 'clip-1' }] };

  beforeEach(() => {
    mocks.debates = [
      completedDebate('debate-1', 'First claim', '2026-07-02T00:01:10.000Z'),
      completedDebate('debate-2', 'Second claim', '2026-07-02T00:02:10.000Z'),
    ];
  });

  it('starts a card with moments on its reel, drawn to the two-tile frame', () => {
    mocks.moments = { 'debate-1': READY };
    render(<DebatesBrowseFeed spaceId="space-1" />);
    activateDebate('First claim');
    const reel = screen.getByTestId('reel-debate-1');
    expect(reel).toHaveAttribute('data-active', 'true');
    expect(reel).toHaveAttribute('data-bar-over-clip', 'true');
    expect(reel).toHaveAttribute('data-surface', 'debate_feed');
    expect(screen.queryByTestId('player-debate-1')).toBeNull();
    // No moments: the full debate, and no button.
    expect(screen.getByTestId('player-debate-2')).toBeInTheDocument();
    expect(within(screen.getByTestId('player-debate-2')).queryByRole('button', { name: 'Moments' })).toBeNull();
  });

  it('switches to the full debate at the moment on screen and back', () => {
    mocks.moments = { 'debate-1': READY };
    mocks.media = { data: { turn_segments: [] }, isError: false };
    render(<DebatesBrowseFeed spaceId="space-1" />);
    activateDebate('First claim');
    fireEvent.click(within(screen.getByTestId('reel-debate-1')).getByRole('button', { name: 'Full debate' }));
    expect(screen.queryByTestId('reel-debate-1')).toBeNull();
    const player = screen.getByTestId('player-debate-1');
    expect(player).toHaveAttribute('data-seek', '41');
    expect(player).toHaveAttribute('data-hold-full-playback', 'false');
    // Only the way back is offered on the full debate.
    expect(within(player).queryByRole('button', { name: 'Full debate' })).toBeNull();
    fireEvent.click(within(player).getByRole('button', { name: 'Moments' }));
    expect(screen.queryByTestId('player-debate-1')).toBeNull();
    expect(screen.getByTestId('reel-debate-1')).toBeInTheDocument();
  });

  it('holds Full debate pressed before the turns were read, then starts it at the moment', () => {
    mocks.moments = { 'debate-1': READY };
    const { rerender } = render(<DebatesBrowseFeed spaceId="space-1" />);
    activateDebate('First claim');
    fireEvent.click(within(screen.getByTestId('reel-debate-1')).getByRole('button', { name: 'Full debate' }));
    const player = () => screen.getByTestId('player-debate-1');
    expect(player()).toHaveAttribute('data-active', 'false');
    expect(player()).toHaveAttribute('data-seek', 'null');
    // It loads nothing meanwhile, so no saved place is resumed before the moment's is known.
    expect(player()).toHaveAttribute('data-release-media', 'true');
    expect(player()).toHaveAttribute('data-preload', 'false');
    mocks.media = { data: { turn_segments: [] }, isError: false };
    rerender(<DebatesBrowseFeed spaceId="space-1" />);
    expect(player()).toHaveAttribute('data-active', 'true');
    expect(player()).toHaveAttribute('data-seek', '41');
  });

  it('holds the full player on its stills, loading nothing, while the moments load', () => {
    mocks.moments = { 'debate-1': { status: 'loading', moments: [] } };
    render(<DebatesBrowseFeed spaceId="space-1" />);
    activateDebate('First claim');
    const player = screen.getByTestId('player-debate-1');
    expect(player).toHaveAttribute('data-active', 'false');
    expect(player).toHaveAttribute('data-release-media', 'true');
    expect(player).toHaveAttribute('data-preload', 'false');
    expect(screen.queryByTestId('reel-debate-1')).toBeNull();
  });

  it('opens the debate a link named on the full debate, with the button to its moments', () => {
    mocks.moments = { 'debate-2': READY };
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" fallback={<div>Entity page</div>} />);
    const player = screen.getByTestId('player-debate-2');
    expect(within(player).queryByRole('button', { name: 'Full debate' })).toBeNull();
    fireEvent.click(within(player).getByRole('button', { name: 'Moments' }));
    expect(screen.getByTestId('reel-debate-2')).toBeInTheDocument();
  });
});

describe('DebatesBrowseFeed — full screen opened from Explore steps through its debates (GEO-3973)', () => {
  const entries = [
    { debateId: 'debate-1', spaceId: 'space-1' },
    { debateId: 'debate-3', spaceId: 'space-2' },
    { debateId: 'debate-2', spaceId: 'space-1' },
  ];

  function queue(overrides: Partial<FullscreenQueue> = {}): FullscreenQueue {
    return {
      entries,
      ended: false,
      loadingMore: false,
      onNearEnd: vi.fn(),
      onActiveChange: vi.fn(),
      returnHref: '/explore',
      backToSource: false,
      historyMarker: null,
      ...overrides,
    };
  }
  const fromExplore = { backToSource: true, historyMarker: { geoFrom: 'explore' as const, geoFromQueue: 'abc' } };

  beforeEach(() => {
    // The space's own feed, which a queue must not show.
    mocks.debates = [completedDebate('debate-9', 'From the space listing', newer)];
    mocks.queued = {
      debates: [
        { debate: completedDebate('debate-1', 'Opened debate', older), spaceId: 'space-1' },
        { debate: completedDebate('debate-3', 'Travel debate', newer), spaceId: 'space-2' },
        { debate: completedDebate('debate-2', 'Third debate', newer), spaceId: 'space-1' },
      ],
      firstSettled: true,
      exhausted: false,
    };
    mocks.processedIds = ['debate-1', 'debate-2', 'debate-3'];
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it("plays Explore's order across spaces instead of the space's feed, each debate with its own space", () => {
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" surface="debate-page" queue={queue()} />);

    expect(headings()).toEqual(['Opened debate', 'Travel debate', 'Third debate']);
    expect(mocks.spaceListEnabled).toBe(false);
    expect(screen.queryByText('From the space listing')).not.toBeInTheDocument();
    // The dark viewer (GEO-3963 round 5): a modal dialog, each debate in the viewer's player.
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByTestId('player-debate-1')).toBeInTheDocument();
    const travel = screen.getByRole('heading', { name: 'Travel debate' }).closest('section')!;
    // Its vote overlay votes on the debate's own claim when no moment names another.
    expect(within(travel).getByTestId('viewer-positions')).toHaveAttribute('data-claim', 'claim-entity-debate-3');

    activateDebate('Travel debate');
    fireEvent.click(within(travel).getByRole('button', { name: /^Open comments/ }));
    expect(screen.getByText('Comments panel for debate-3')).toHaveAttribute('data-space', 'space-2');
  });

  it("names each debate under its own space in the URL, keeping the queue and Explore's Back marker", () => {
    window.history.replaceState({ geoFrom: 'explore' }, '', '/space/space-1/debate-1?fq=abc');
    const onActiveChange = vi.fn();
    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="debate-1"
        surface="debate-page"
        queue={queue({ onActiveChange })}
      />
    );

    activateDebate('Travel debate');
    expect(`${window.location.pathname}${window.location.search}`).toBe('/space/space-2/debate3?fq=abc');
    expect(window.history.state).toMatchObject({ geoFrom: 'explore' });
    expect(onActiveChange).toHaveBeenLastCalledWith('debate-3');
  });

  it('steps with Previous and Next: Previous is off on the debate opened, and a press reads as manual', () => {
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo;
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" surface="debate-page" queue={queue()} />);
    activateDebate('Opened debate');

    expect(screen.getByRole('button', { name: 'Previous debate' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Next debate' }));
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo.mock.calls[0]![0]).toMatchObject({ behavior: 'smooth' });

    mocks.captured.length = 0;
    activateDebate('Travel debate');
    expect(mocks.captured).toEqual([
      expect.objectContaining({
        event: 'debate_navigation',
        properties: expect.objectContaining({ debate_id: 'debate-3', trigger: 'manual' }),
      }),
    ]);
    expect(screen.getByRole('button', { name: 'Previous debate' })).toBeEnabled();
  });

  it('asks for more as the viewer nears the end of what is queued, and Next stops at the last debate', () => {
    mocks.queued = { ...mocks.queued, exhausted: true };
    const onNearEnd = vi.fn();
    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="debate-1"
        surface="debate-page"
        queue={queue({ onNearEnd })}
      />
    );

    activateDebate('Third debate');
    expect(onNearEnd).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Next debate' })).toBeDisabled();
  });

  it('does not ask for more while debates are still unread in the queue', () => {
    const onNearEnd = vi.fn();
    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="debate-1"
        surface="debate-page"
        queue={queue({ onNearEnd })}
      />
    );

    activateDebate('Third debate');
    expect(onNearEnd).not.toHaveBeenCalled();
  });

  it('closes with Back when it was pushed from Explore, and to the Explore view otherwise', () => {
    window.history.replaceState({ geoFrom: 'explore' }, '', '/space/space-1/debate-1?fq=abc');
    const { unmount } = render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="debate-1"
        surface="debate-page"
        queue={queue(fromExplore)}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close full view' }));
    expect(mocks.router.back).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).not.toHaveBeenCalled();
    unmount();

    window.history.replaceState(null, '', '/space/space-1/debate-1?fq=abc');
    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="debate-1"
        surface="debate-page"
        queue={queue({ returnHref: '/explore?sort=top' })}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close full view' }));
    expect(mocks.router.push).toHaveBeenCalledWith('/explore?sort=top');
  });

  it("still goes Back, and puts the marker back, after Next's refresh dropped it from history.state", () => {
    window.history.replaceState({ geoFrom: 'explore' }, '', '/space/space-1/debate-1?fq=abc');
    render(
      <DebatesBrowseFeed
        spaceId="space-1"
        initialDebateId="debate-1"
        surface="debate-page"
        queue={queue(fromExplore)}
      />
    );
    // A sign-in's `router.refresh()` rewrites the entry with Next's keys only.
    window.history.replaceState({ __NA: true }, '', window.location.href);

    // Before any move puts it back: Close goes by what the page knew when it opened.
    fireEvent.click(screen.getByRole('button', { name: 'Close full view' }));
    expect(mocks.router.back).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).not.toHaveBeenCalled();

    activateDebate('Travel debate');
    expect(window.history.state).toMatchObject({ geoFrom: 'explore', geoFromQueue: 'abc' });
  });

  it('shows no pager or Close on a cold link, which keeps the space feed', () => {
    mocks.debates = [completedDebate('debate-1', 'Opened debate', newer)];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-1" surface="debate-page" />);

    expect(mocks.spaceListEnabled).toBe(true);
    expect(screen.queryByRole('group', { name: 'Navigate debates' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close full view' })).not.toBeInTheDocument();
    // No dark viewer either: the cold debate page is today's.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('DebatesBrowseFeed — the Debate page scrolls into its claim, not the next debate (GEO-3869)', () => {
  const linked = () => completedDebate('debate-2', 'Linked debate', '2026-07-01T00:01:10.000Z');
  const others = () => [
    completedDebate('debate-1', 'Newest debate', '2026-07-03T00:01:10.000Z'),
    completedDebate('debate-3', 'Older debate', '2026-06-30T00:01:10.000Z'),
  ];
  const below = (debate: Debate) => <div data-testid="claim-content">Supporting claims for {debate.claim.claim}</div>;
  const scroller = () => document.querySelector('.overflow-y-auto') as HTMLElement;

  it('shows only the linked debate, with the claim content below it, once everything has settled', () => {
    mocks.debates = [linked(), ...others()];
    mocks.bestOrderIds = ['debate-3', 'debate-1'];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" belowLinkedDebate={below} />);

    expect(screen.getAllByTestId(/^player-/).map(el => el.dataset.testid)).toEqual(['player-debate-2']);
    const content = screen.getByTestId('claim-content');
    expect(content).toHaveTextContent('Supporting claims for Linked debate');
    // Below the debate, inside the one scroll.
    const card = screen.getByTestId('player-debate-2').closest('section');
    expect(card?.compareDocumentPosition(content) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(scroller()).toContainElement(content);
  });

  it('is a plain scroll, with no snapping back to the debate and nothing that loads more debates', () => {
    mocks.debates = [
      linked(),
      ...others(),
      ...Array.from({ length: 8 }, (_, i) => completedDebate(`debate-x${i}`, `Extra ${i}`, '2026-06-01T00:01:10.000Z')),
    ];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" belowLinkedDebate={below} />);

    expect(scroller().className).not.toMatch(/snap-mandatory/);
    expect(screen.getAllByTestId(/^player-/)).toHaveLength(1);
    // The debate fills the first screen (at least), unsnapped, so the claim starts just below the fold,
    // a section's gap below the debate.
    const card = screen.getByTestId('player-debate-2').closest('section')?.className ?? '';
    expect(card).toMatch(/\bmin-h-full\b/);
    expect(card).toMatch(/\bpb-10\b/);
    expect(card).not.toMatch(/snap-start|(^|\s)h-full\b|md:h-auto/);
    // The load-more sentinel is the only observed element that is not a debate card.
    const observed = observers.flatMap(record => [...record.elements]);
    expect(observed.every(element => element.tagName === 'SECTION')).toBe(true);
  });

  it('pauses the debate when it is scrolled away into the claim, and plays it again on coming back', () => {
    mocks.debates = [linked()];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" belowLinkedDebate={below} />);
    expect(screen.getByTestId('player-debate-2')).toHaveAttribute('data-active', 'true');

    const section = screen.getByTestId('player-debate-2').closest('section')!;
    const fire = (ratio: number) => {
      const observer = observers.find(record => record.elements.has(section))!;
      act(() => {
        observer.callback(
          [
            {
              target: section,
              isIntersecting: ratio > 0,
              intersectionRatio: ratio,
            } as unknown as IntersectionObserverEntry,
          ],
          observer.instance
        );
      });
    };
    fire(0.1);
    expect(screen.getByTestId('player-debate-2')).toHaveAttribute('data-active', 'false');
    fire(0.6);
    expect(screen.getByTestId('player-debate-2')).toHaveAttribute('data-active', 'true');
  });

  it('adds nothing below a debate the content function has nothing for', () => {
    mocks.debates = [linked(), ...others()];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" belowLinkedDebate={() => null} />);
    expect(screen.getAllByTestId(/^player-/)).toHaveLength(1);
    expect(screen.queryByTestId('claim-content')).not.toBeInTheDocument();
  });

  it('leaves the Debates tab a feed of the space’s debates', () => {
    mocks.debates = [linked(), ...others()];
    render(<DebatesBrowseFeed spaceId="space-1" initialDebateId="debate-2" surface="debates-tab" />);
    expect(screen.getAllByTestId(/^player-/)).toHaveLength(3);
    expect(scroller().className).toMatch(/snap-mandatory/);
  });
});
