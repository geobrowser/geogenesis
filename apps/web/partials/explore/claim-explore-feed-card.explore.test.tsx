import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react';

import type React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateClaim } from '~/core/debates/api';
import type { ExploreFeedItem } from '~/core/explore/fetch-explore-feed';
import type { Entity } from '~/core/types';

import { ClaimExploreFeedCard } from './claim-explore-feed-card';

// GEO-3968: the claim card under `look="explore"`. Today's card has its own suite
// (claim-explore-feed-card.test.tsx); this one is about what the explore look keeps from it — the
// near-viewport gate, the geo-chat row, the readiness backfill — and what it leaves out (B9: the
// debate offer and the comment box a vote opens).

function render(ui: React.ReactElement) {
  const queryClient = new QueryClient();
  return rtlRender(ui, {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  });
}

const mocks = vi.hoisted(() => ({
  isPersonal: false as boolean | undefined,
  entity: null as Entity | null,
  entityLoading: false,
  entityEnabledCalls: [] as boolean[],
  row: null as DebateClaim | null,
  rowLoading: false,
  rowEnabledCalls: [] as boolean[],
  summaryEnabledCalls: [] as boolean[],
  controlArgs: [] as Array<Record<string, unknown>>,
  backfillArgs: [] as Array<Record<string, unknown>>,
  commentCountArgs: [] as Array<{ seed: number | null | undefined; options: unknown }>,
  controlsProps: [] as Array<Record<string, unknown>>,
  shareProps: [] as Array<Record<string, unknown>>,
  openComments: vi.fn(),
}));

// The card's title links to the claim page, which reads the app router (GEO-3963 C1).
vi.mock('next/navigation', async importOriginal => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('~/core/hooks/use-is-personal-space', () => ({ useIsPersonalSpace: () => mocks.isPersonal }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({
  usePersonalSpaceId: () => ({ personalSpaceId: null, isRegistered: false, isLoading: false }),
}));
vi.mock('~/core/state/pending-personal-space', () => ({
  usePendingPersonalSpace: () => ({ isPending: false, pending: null }),
  pendingPersonalSpaceId: (topicId: string) => `pending:${topicId}`,
  isPendingPersonalSpaceId: () => false,
  PENDING_PERSONAL_SPACE_PREFIX: 'pending:',
}));

vi.mock('~/core/hooks/use-comment-count', () => ({
  useCommentCount: (_id: string, seed: number | null | undefined, options: unknown) => {
    mocks.commentCountArgs.push({ seed, options });
    return seed ?? 0;
  },
}));

vi.mock('~/core/sync/use-store', () => ({
  useQueryEntity: ({ enabled = true }: { enabled?: boolean }) => {
    mocks.entityEnabledCalls.push(enabled);
    return { entity: enabled ? mocks.entity : null, isLoading: enabled && mocks.entityLoading };
  },
}));

vi.mock('~/core/debates/hooks', () => ({
  useDebateClaims: (_spaceId: string, _ids: string[], enabled: boolean) => {
    mocks.rowEnabledCalls.push(enabled);
    return {
      data: enabled && mocks.row ? { claims: [mocks.row] } : { claims: [] },
      isLoading: enabled && mocks.rowLoading,
      error: null,
    };
  },
}));

vi.mock('~/core/debates/backfill-readiness-for-held-position', () => ({
  trustedIndexedPosition: () => null,
  useBackfillReadinessForHeldPosition: (args: Record<string, unknown>) => {
    mocks.backfillArgs.push(args);
  },
}));

vi.mock('~/core/claims/browse/claim-response-summary', async importOriginal => {
  const actual = await importOriginal<typeof import('~/core/claims/browse/claim-response-summary')>();
  return {
    ...actual,
    useClaimResponseSummary: (_entityId: string, _spaceId: string, _kind: string, enabled = true) => {
      mocks.summaryEnabledCalls.push(enabled);
      return {
        ...actual.summarizeClaimResponses(3, 1),
        isLoading: false,
        hasCounts: true,
        viewerDirection: null,
        viewerSpaceId: null,
      };
    },
  };
});

vi.mock('~/core/debates/matchmaking/matchmaking-claim-card', () => ({
  PositionRow: () => <div data-testid="default-pills" />,
  useClaimPositionControl: (args: Record<string, unknown>) => {
    mocks.controlArgs.push(args);
    return {
      viewerPosition: null,
      localVoteSide: null,
      optimisticPositions: [],
      respond: vi.fn(),
      actionTitle: () => '',
      responseError: null,
      canRespond: Boolean(args.answersReady),
      isResponsePending: false,
      isResponseSubmitting: false,
      isConnected: false,
    };
  },
}));

// The explore row itself (the pill, the results band) has its own suite; here it records what the card
// hands it and draws the end slot, which is the card's own.
vi.mock('~/core/debates/browse/debate-claim-controls', () => ({
  DebateClaimControls: (props: Record<string, unknown> & { endSlot?: React.ReactNode }) => {
    mocks.controlsProps.push(props);
    return <div data-testid="explore-controls">{props.endSlot}</div>;
  },
}));

vi.mock('~/core/claims/browse/claim-position-comment', () => ({
  ClaimPositionCommentControl: () => <div data-testid="comment-control" />,
}));
vi.mock('~/core/claims/browse/claim-end-slot', () => ({
  ClaimEndSlot: () => <div data-testid="end-slot" />,
}));
vi.mock('~/core/claims/browse/claim-side-responders', () => ({
  ClaimSideResponders: () => null,
}));

vi.mock('~/core/hooks/use-entity-comments-panel', () => ({
  useEntityCommentsPanel: () => ({ commentsTarget: null, openComments: mocks.openComments, closeComments: vi.fn() }),
}));

vi.mock('~/core/sharing/lazy-entity-share-dialog', () => ({
  EntityShareDialog: (props: Record<string, unknown>) => {
    mocks.shareProps.push(props);
    return props.open ? <div role="dialog" aria-label={`Share ${String(props.kind)}`} /> : null;
  },
}));

vi.mock('~/core/hooks/use-entity-side-panel', () => ({ useEntitySidePanel: () => ({ openSidePanel: vi.fn() }) }));
vi.mock('~/core/hooks/use-privy-sign-in', () => ({ usePrivySignIn: () => vi.fn() }));
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({
    children,
    href,
    entityId: _entityId,
    spaceId: _spaceId,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; entityId?: string; spaceId?: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('~/design-system/fallback-image', () => ({ FallbackImage: () => <span data-testid="image" /> }));
vi.mock('./explore-join-space-button', () => ({
  ExploreJoinSpaceButton: ({ variant, label }: { variant?: string; label?: string }) => (
    <button type="button" data-variant={variant}>
      {label}
    </button>
  ),
}));
vi.mock('~/core/follows/follow-button', () => ({
  FollowButton: ({ variant }: { variant?: string }) => (
    <button type="button" data-variant={variant}>
      Follow
    </button>
  ),
}));

type ObserverRecord = {
  callback: IntersectionObserverCallback;
  elements: Set<Element>;
  instance: IntersectionObserver;
};
let observers: ObserverRecord[] = [];

const CLAIM_ID = '96f859efa1ca4b229372c86ad58b694b';

const item: ExploreFeedItem = {
  entityId: CLAIM_ID,
  spaceId: 'space-1',
  spaceName: 'Global Politics',
  spaceImage: null,
  types: [{ id: '96f859ef-a1ca-4b22-9372-c86ad58b694b', name: 'Claim' }],
  createdAtSec: 0,
  title: 'Ukrainian drones struck a St. Petersburg oil terminal.',
  description: null,
  imageUrl: null,
  commentCount: 4,
  activityCount: 12,
  activityCommentCount: 4,
  recordingUrls: [],
  debateVideoUrls: [],
  debateClaim: null,
  isMemberOrEditor: false,
  hasPendingMembershipRequest: false,
};

const row = {
  claim_entity_id: CLAIM_ID,
  space_id: 'space-1',
  claim: item.title,
  online_choices: [],
} as unknown as DebateClaim;

beforeEach(() => {
  observers = [];
  mocks.isPersonal = false;
  mocks.entity = null;
  mocks.entityLoading = false;
  mocks.entityEnabledCalls = [];
  mocks.row = null;
  mocks.rowLoading = false;
  mocks.rowEnabledCalls = [];
  mocks.summaryEnabledCalls = [];
  mocks.controlArgs = [];
  mocks.backfillArgs = [];
  mocks.commentCountArgs = [];
  mocks.controlsProps = [];
  mocks.shareProps = [];
  mocks.openComments.mockReset();

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = '0px';
    readonly scrollMargin = '0px';
    readonly thresholds = [0];
    private readonly record: ObserverRecord;
    constructor(callback: IntersectionObserverCallback) {
      this.record = { callback, elements: new Set(), instance: this };
      observers.push(this.record);
    }
    observe(element: Element) {
      this.record.elements.add(element);
    }
    unobserve(element: Element) {
      this.record.elements.delete(element);
    }
    disconnect() {
      this.record.elements.clear();
    }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function scrollIntoRange() {
  act(() => {
    for (const record of observers) {
      for (const element of record.elements) {
        record.callback(
          [{ target: element, isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry],
          record.instance
        );
      }
    }
  });
}

const lastControls = () => mocks.controlsProps.at(-1)!;

describe('ClaimExploreFeedCard look="explore" (GEO-3968)', () => {
  it('draws the header: the space badge, "Claims" and "+ Join"', () => {
    render(<ClaimExploreFeedCard item={item} look="explore" />);

    const badge = screen.getByRole('link', { name: 'Global Politics' });
    expect(badge).toHaveAttribute('data-space-badge', 'space');
    expect(badge.getAttribute('href')).toContain('space-1');
    expect(screen.getByText('Claims')).toBeInTheDocument();
    const join = screen.getByRole('button', { name: 'Join' });
    expect(join).toHaveAttribute('data-variant', 'explore-pill');
    // In the reserved slot, so the header does not shift when the space's type lands.
    expect(join.closest('[data-explore-offer-slot]')).not.toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: item.title })).toBeInTheDocument();
  });

  it("offers a person's space a Follow pill, and members nothing", () => {
    mocks.isPersonal = true;
    const { unmount } = render(<ClaimExploreFeedCard item={item} look="explore" />);
    expect(screen.getByRole('button', { name: 'Follow' })).toHaveAttribute('data-variant', 'pill');
    expect(screen.getByRole('link', { name: 'Global Politics' })).toHaveAttribute('data-space-badge', 'person');
    unmount();

    mocks.isPersonal = false;
    render(<ClaimExploreFeedCard item={{ ...item, isMemberOrEditor: true }} look="explore" />);
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
    expect(document.querySelector('[data-explore-offer-slot]')).toBeNull();
  });

  it('holds the Join slot invisible until it knows whether the space is a person', () => {
    mocks.isPersonal = undefined;
    render(<ClaimExploreFeedCard item={item} look="explore" />);
    expect(document.querySelector('[data-explore-offer-slot]')).toHaveClass('invisible');
  });

  it('has no debate offer and no comment box (B9), and no verdict column', () => {
    mocks.row = row;
    render(<ClaimExploreFeedCard item={item} look="explore" />);
    scrollIntoRange();

    expect(screen.queryByTestId('end-slot')).toBeNull();
    expect(screen.queryByTestId('comment-control')).toBeNull();
    expect(screen.queryByTestId('claim-verdict-placeholder')).toBeNull();
    // Nor the lookup that exists only to agree with the offer.
    expect(mocks.controlArgs.every(args => args.offersDebate === false)).toBe(true);
  });

  it('keeps both on the default look', () => {
    mocks.row = row;
    render(<ClaimExploreFeedCard item={item} />);
    scrollIntoRange();

    expect(screen.getByTestId('end-slot')).toBeInTheDocument();
    expect(screen.getByTestId('comment-control')).toBeInTheDocument();
    expect(mocks.controlArgs.every(args => args.offersDebate === true)).toBe(true);
  });

  it('votes through the explore row with the results band, and Share and Comments beside it', () => {
    render(<ClaimExploreFeedCard item={item} look="explore" />);
    scrollIntoRange();

    const props = lastControls();
    expect(props).toMatchObject({ claimId: CLAIM_ID, spaceId: 'space-1', look: 'explore' });
    expect(props.summaryLayout).toBe('results-reveal');
    expect(props.response).toMatchObject({ responseKind: expect.any(String), isViewerResponseResolved: true });
    expect((props.response as { summary: { total: number } }).summary.total).toBe(4);

    expect(screen.getByRole('button', { name: 'Share claim' })).toHaveAttribute(
      'data-geo-analytics-label',
      'Claim share'
    );
    expect(screen.getByRole('button', { name: '4 comments' })).toHaveAttribute(
      'data-geo-analytics-label',
      'Claim comments'
    );
  });

  it("counts the claim's own comments, not its whole activity, since the button opens those", () => {
    render(<ClaimExploreFeedCard item={item} look="explore" />);

    expect(mocks.commentCountArgs.at(-1)).toEqual({ seed: 4, options: { commentsInSeed: undefined } });
    fireEvent.click(screen.getByRole('button', { name: '4 comments' }));
    expect(mocks.openComments).toHaveBeenCalledWith(CLAIM_ID, 'space-1', 'claim');
  });

  it('opens the claim share sheet', () => {
    render(<ClaimExploreFeedCard item={item} look="explore" />);
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Share claim' }));

    expect(screen.getByRole('dialog', { name: 'Share claim' })).toBeInTheDocument();
    expect(mocks.shareProps.at(-1)).toMatchObject({
      kind: 'claim',
      entityId: CLAIM_ID,
      spaceId: 'space-1',
      title: item.title,
    });
  });

  it('keeps every read behind the near-viewport gate, and the results band pending until they land', () => {
    mocks.row = row;
    render(<ClaimExploreFeedCard item={item} look="explore" />);

    expect(mocks.entityEnabledCalls.every(enabled => !enabled)).toBe(true);
    expect(mocks.rowEnabledCalls.every(enabled => !enabled)).toBe(true);
    expect(mocks.summaryEnabledCalls.every(enabled => !enabled)).toBe(true);
    expect(lastControls().resultsPending).toBe(true);

    scrollIntoRange();

    expect(mocks.entityEnabledCalls.at(-1)).toBe(true);
    expect(mocks.rowEnabledCalls.at(-1)).toBe(true);
    expect(mocks.summaryEnabledCalls.at(-1)).toBe(true);
    expect(lastControls().resultsPending).toBe(false);
  });

  it('says the results are unavailable, not loading, once the reads settle without the claim', () => {
    render(<ClaimExploreFeedCard item={item} look="explore" />);
    scrollIntoRange();
    // Neither geo-chat nor the graph answered: nothing is in flight any more.
    expect(lastControls().resultsPending).toBe(false);
  });

  it('stays pending while a read is in flight', () => {
    mocks.entityLoading = true;
    render(<ClaimExploreFeedCard item={item} look="explore" />);
    scrollIntoRange();
    expect(lastControls().resultsPending).toBe(true);
  });

  it("stands the viewer up on a held position from geo-chat's row, as today's card does", () => {
    mocks.row = row;
    render(<ClaimExploreFeedCard item={item} look="explore" />);
    scrollIntoRange();

    expect(mocks.backfillArgs.at(-1)).toMatchObject({ readiness: row, entityId: CLAIM_ID, spaceId: 'space-1' });
  });
});
