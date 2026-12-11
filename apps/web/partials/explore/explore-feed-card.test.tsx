import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import type React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ActionContextProvider, useActionContext } from '~/core/action-context-provider';
import { EXPLORE_TITLE_CLASS_NAME as EXPLORE_DEBATE_CLAIM_CLASS_NAME } from '~/core/debates/browse/debate-claim-footer';
import type { ExploreFeedItem } from '~/core/explore/fetch-explore-feed';
import { RANKING_BLOCK_TYPE_ID } from '~/core/ranking-block-ids';

import {
  EXPLORE_DEBATE_BELOW_CLAIM_CLASS,
  EXPLORE_DEBATE_DESKTOP_FIT_WIDTH,
  EXPLORE_DEBATE_MEDIA_BOX_CLASS,
  EXPLORE_DEBATE_MEDIA_WIDTH,
} from './explore-card/explore-debate-card-size';
import { ExploreFeedCard } from './explore-feed-card';
import { ExploreTypeTag } from './explore-type-tag';

const { attribute } = vi.hoisted(() => ({ attribute: vi.fn() }));

// The claim card's response controls reach this module, whose top-level `atomWithStorage` runs on
// import — and under Node's own webstorage, which shadows jsdom's with an object that has no
// getItem, that import takes the whole suite down before a test runs. Mocked rather than worked
// around in a setup file so the file stands on its own.
// The meta row's Join/Follow offer reads the space type and the viewer (GEO-3236); both have their
// own suites.
vi.mock('~/core/hooks/use-is-personal-space', () => ({ useIsPersonalSpace: () => undefined }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({
  usePersonalSpaceId: () => ({ personalSpaceId: null, isRegistered: false, isLoading: false }),
}));

vi.mock('~/core/state/pending-personal-space', () => ({
  usePendingPersonalSpace: () => ({ isPending: false, pending: null }),
  pendingPersonalSpaceId: (topicId: string) => `pending:${topicId}`,
  isPendingPersonalSpaceId: () => false,
  PENDING_PERSONAL_SPACE_PREFIX: 'pending:',
}));

vi.mock('./claim-explore-feed-card', async () => {
  const { useActionScope } = await vi.importActual<typeof import('~/core/action-context-provider')>(
    '~/core/action-context-provider'
  );
  return {
    ClaimExploreFeedCard: ({
      item,
      titleOpensSidePanel,
      variant,
      look,
    }: {
      item: { title: string };
      titleOpensSidePanel?: boolean;
      variant?: string;
      look?: string;
    }) => (
      <div
        data-testid="claim-card"
        data-opens-side-panel={String(titleOpensSidePanel)}
        data-variant={variant}
        data-look={look}
        data-surface-variant={String(useActionScope().variant)}
      >
        {item.title}
      </div>
    ),
  };
});

vi.mock('~/design-system/fallback-image', () => ({
  FallbackImage: () => <div data-testid="image" />,
}));

vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

// EntityRowActions carries the vote buttons and the claim debate toggle, both of which reach into
// the sync engine; the card only needs it to occupy the actions slot.
vi.mock('~/partials/entity-page/entity-row-actions', () => ({
  EntityRowActions: ({ children, className }: { children: React.ReactNode; className?: string }) => {
    const getContext = useActionContext('entity_vote_buttons', 'entity', item.entityId);
    return (
      <div data-testid="row-actions" className={className}>
        <button onClick={() => attribute(getContext())}>Record action</button>
        {children}
      </div>
    );
  },
}));

vi.mock('./explore-join-space-button', () => ({
  ExploreJoinSpaceButton: () => null,
}));

// The ranking body pulls the sync store; stub it and surface whatever `actions` it is handed so we
// can assert the card still threads a comment link into rankings.
vi.mock('./explore-ranking-card-body', () => ({
  RankingCardBody: ({ actions, titleOpensSidePanel }: { actions?: React.ReactNode; titleOpensSidePanel?: boolean }) => (
    <div data-testid="ranking-body" data-opens-side-panel={String(titleOpensSidePanel)}>
      {actions}
    </div>
  ),
}));

vi.mock('./topic-explore-feed-card', () => ({
  TopicExploreFeedCardArticle: (props: { item: ExploreFeedItem; counts: unknown }) => (
    <div data-testid="topic-card" data-counts={String(props.counts)}>
      {props.item.title}
    </div>
  ),
}));

vi.mock('./debate-explore-feed-card', () => ({
  DebateExploreFeedCard: ({
    fallback,
    titleOpensSidePanel,
  }: {
    fallback: React.ReactNode;
    titleOpensSidePanel?: boolean;
  }) => (
    <div data-testid="debate-card" data-opens-side-panel={String(titleOpensSidePanel)}>
      {fallback}
    </div>
  ),
}));

// The link's own behaviour has its own suite; here we only need to see which flag it was handed.
vi.mock('./explore-card-entity-link', () => ({
  ExploreCardEntityLink: ({ children, opensSidePanel }: { children: React.ReactNode; opensSidePanel?: boolean }) => (
    <a href="#" data-testid="card-title-link" data-opens-side-panel={String(opensSidePanel)}>
      {children}
    </a>
  ),
}));

const item: ExploreFeedItem = {
  entityId: 'claim-1',
  spaceId: 'space-1',
  spaceName: 'Space',
  spaceImage: null,
  types: [{ id: 'claim', name: 'Claim' }],
  createdAtSec: 0,
  title: 'A claim',
  description: null,
  imageUrl: 'ipfs://image',
  commentCount: 2,
  recordingUrls: [],
  debateVideoUrls: [],
  debateClaim: null,
  isMemberOrEditor: true,
  hasPendingMembershipRequest: false,
};

afterEach(cleanup);

describe('ExploreFeedCard', () => {
  it('routes Topic-typed items to the topic card, without connection counts (GEO-3191)', () => {
    const topicItem: ExploreFeedItem = {
      ...item,
      types: [{ id: '5ef5a586-0f27-4d8e-8f6c-59ae5b3e89e2', name: 'Topic' }],
      title: 'Nuclear energy',
    };
    render(<ExploreFeedCard item={topicItem} />);

    expect(screen.getByTestId('topic-card')).toHaveAttribute('data-counts', 'null');
    expect(screen.getByText('Nuclear energy')).toBeInTheDocument();
  });

  it('routes Debate-typed items to the debate card with the generic card as fallback', () => {
    // Hyphenated on purpose: type-id comparison must ignore hyphenation.
    const debateItem: ExploreFeedItem = {
      ...item,
      types: [{ id: 'fd51f935-2063-4617-be39-7b672b23364c', name: 'Debate' }],
      title: 'A debate',
    };
    render(<ExploreFeedCard item={debateItem} />);

    const debateCard = screen.getByTestId('debate-card');
    // The generic card is handed over as the fallback, ready to render when the debate can't play.
    expect(debateCard.contains(screen.getByText('A debate'))).toBe(true);
  });

  /**
   * The two renditions of a debate must head the card identically. `DebateExploreFeedCard` paints
   * first, headed by the claim, and only swaps to this fallback once its viewport-gated geo-chat
   * lookups come back saying the debate has no playable video. A fallback headed by the debate's
   * own name would re-title the card under a reader mid-scroll — the very thing reading the claim
   * off the graph, rather than out of geo-chat, exists to avoid.
   */
  it('heads the fallback with the claim too, so an unwatchable debate does not re-title itself', () => {
    const debateItem: ExploreFeedItem = {
      ...item,
      types: [{ id: 'fd51f935-2063-4617-be39-7b672b23364c', name: 'Debate' }],
      title: 'Ada vs. Blaise on Fast fashion should be discouraged',
      debateClaim: { entityId: 'claim-1', name: 'Fast fashion should be discouraged' },
    };
    render(<ExploreFeedCard item={debateItem} />);

    const fallback = screen.getByTestId('debate-card');
    expect(fallback.contains(screen.getByText('Fast fashion should be discouraged'))).toBe(true);
    expect(screen.queryByText(debateItem.title)).toBeNull();
  });

  it('applies compact debate chrome to the unwatchable fallback', () => {
    const debateItem: ExploreFeedItem = {
      ...item,
      types: [{ id: 'fd51f935-2063-4617-be39-7b672b23364c', name: 'Debate' }],
      title: 'Ada vs. Blaise on Fast fashion should be discouraged',
      debateClaim: { entityId: 'claim-1', name: 'Fast fashion should be discouraged' },
    };
    render(<ExploreFeedCard item={debateItem} compactDebateChrome />);

    expect(screen.queryByText('Debate')).toBeNull();
    expect(screen.getByText('Space').closest('div')).toHaveClass('flex-nowrap', 'overflow-hidden');
    expect(screen.getByRole('heading', { name: 'Fast fashion should be discouraged' })).toHaveClass('line-clamp-2');
    // The gallery no longer adds a frame, so the fallback owns one too.
    expect(screen.getByRole('article')).toHaveClass('rounded-lg', 'border', 'p-3');
    expect(screen.getByRole('article')).not.toHaveClass('border-b');
  });

  it('draws no age in either meta row', () => {
    const fiveDaysAgo = Math.floor(Date.now() / 1000) - 5 * 86400;
    const age = / ago$|just now/;
    render(<ExploreFeedCard item={{ ...item, createdAtSec: fiveDaysAgo }} />);
    expect(screen.queryByText(age)).toBeNull();

    cleanup();
    // Compact chrome is what routes the debate fallback through `DebateExploreMetaRow` rather than
    // the generic row above; without it this half would check the same row twice.
    const debateItem: ExploreFeedItem = {
      ...item,
      createdAtSec: fiveDaysAgo,
      types: [{ id: 'fd51f935-2063-4617-be39-7b672b23364c', name: 'Debate' }],
    };
    render(<ExploreFeedCard item={debateItem} compactDebateChrome />);
    expect(screen.getByText('Space').closest('div')).toHaveClass('flex-nowrap');
    expect(screen.queryByText(age)).toBeNull();
  });

  it('draws every type as the same pill the debate card uses', () => {
    render(<ExploreFeedCard item={{ ...item, types: [{ id: 'some-other-type', name: 'Person' }] }} />);
    const tag = screen.getByText('Person');

    cleanup();
    render(<ExploreTypeTag>Debate</ExploreTypeTag>);
    for (const className of screen.getByText('Debate').classList) expect(tag).toHaveClass(className);
  });

  it('does not route non-debate items to the debate card', () => {
    render(<ExploreFeedCard item={item} />);
    expect(screen.queryByTestId('debate-card')).toBeNull();
  });

  it('routes Claim-typed items to the claim card', () => {
    // Hyphenated on purpose: type-id comparison must ignore hyphenation.
    const claimItem: ExploreFeedItem = {
      ...item,
      types: [{ id: '96f859ef-a1ca-4b22-9372-c86ad58b694b', name: 'Claim' }],
      title: 'Ukrainian drones struck a St. Petersburg oil terminal.',
    };
    render(<ExploreFeedCard item={claimItem} />);

    expect(screen.getByTestId('claim-card').textContent).toBe(claimItem.title);
  });

  it('forwards the mobile debates-panel variant only to Claim cards', () => {
    const claimItem: ExploreFeedItem = {
      ...item,
      types: [{ id: '96f859ef-a1ca-4b22-9372-c86ad58b694b', name: 'Claim' }],
    };
    render(<ExploreFeedCard item={claimItem} claimCardVariant="debate-panel-mobile" />);

    expect(screen.getByTestId('claim-card')).toHaveAttribute('data-variant', 'debate-panel-mobile');
  });

  it('names the redesigned cards apart in analytics, and leaves the default look as it was (GEO-3963)', () => {
    const claimItem: ExploreFeedItem = {
      ...item,
      types: [{ id: '96f859ef-a1ca-4b22-9372-c86ad58b694b', name: 'Claim' }],
    };
    const { unmount } = render(<ExploreFeedCard item={claimItem} claimCardVariant="debate-panel-mobile" />);
    expect(screen.getByTestId('claim-card')).toHaveAttribute('data-surface-variant', 'debate-panel-mobile');
    expect(screen.getByTestId('claim-card')).not.toHaveAttribute('data-look', 'explore');
    unmount();

    render(<ExploreFeedCard item={claimItem} look="explore" />);
    expect(screen.getByTestId('claim-card')).toHaveAttribute('data-surface-variant', 'explore_redesign');
    expect(screen.getByTestId('claim-card')).toHaveAttribute('data-look', 'explore');
  });

  it('leaves every other type on the generic card', () => {
    // The constraint this whole card is gated by: a claim looks different, and nothing else moves.
    // `item` is typed with a name of "Claim" but not the Claim *id*, which is exactly the trap —
    // the gate reads ids, and a card must not change because a type happens to be called Claim.
    render(<ExploreFeedCard item={item} />);
    expect(screen.queryByTestId('claim-card')).toBeNull();

    cleanup();
    render(<ExploreFeedCard item={{ ...item, types: [{ id: 'some-other-type', name: 'Person' }] }} />);
    expect(screen.queryByTestId('claim-card')).toBeNull();
    expect(screen.queryByTestId('row-actions')).not.toBeNull();
  });

  it('routes card actions through EntityRowActions so claims keep their debate toggle', () => {
    render(<ExploreFeedCard item={item} />);

    const rowActions = screen.getByTestId('row-actions');
    expect(rowActions.contains(screen.getByText('2').closest('a'))).toBe(true);
  });

  it('links comments to the entity comments anchor with the comment count', () => {
    render(<ExploreFeedCard item={item} />);

    const commentLink = screen.getByText('2').closest('a');
    expect(commentLink).not.toBeNull();
    expect(commentLink?.getAttribute('href')).toContain('#entity-comments');
  });

  it('gives ranking cards the same actions row as every other card type', () => {
    const rankingItem: ExploreFeedItem = {
      ...item,
      types: [{ id: RANKING_BLOCK_TYPE_ID, name: 'Ranking' }],
      title: 'A ranking',
    };
    render(<ExploreFeedCard item={rankingItem} />);

    // The block is voteable in its own right, so it gets the actions row rather than a bare
    // comment link — threaded through the body's `actions` alongside its own "Rank" CTA.
    const rowActions = screen.getByTestId('row-actions');
    const commentLink = screen.getByText('2').closest('a');
    expect(commentLink).not.toBeNull();
    expect(commentLink?.getAttribute('href')).toContain('#entity-comments');
    expect(rowActions.contains(commentLink)).toBe(true);
    expect(screen.getByTestId('ranking-body').contains(rowActions)).toBe(true);
  });
  // GEO-2757. The flag travels page -> EntityFeed -> ExploreFeedCard -> body -> title, and every
  // rendition draws its own title, so a card type added later is exactly what goes quietly
  // unwired. One case per rendition, and one for the default (off) that keeps the card's other
  // homes navigating.
  describe('titleOpensSidePanel', () => {
    const COMMUNITY_CALL_TYPE_ID = '0419ca20118b4cdb84dfdb9ed73b50c2';
    const DEBATE_TYPE_ID = 'fd51f935-2063-4617-be39-7b672b23364c';

    it('reaches the default card title', () => {
      render(<ExploreFeedCard item={item} titleOpensSidePanel />);
      expect(screen.getByTestId('card-title-link')).toHaveAttribute('data-opens-side-panel', 'true');
    });

    it('reaches the community call card title', () => {
      const call = { ...item, types: [{ id: COMMUNITY_CALL_TYPE_ID, name: 'Community call' }] };
      render(<ExploreFeedCard item={call} titleOpensSidePanel />);
      expect(screen.getByTestId('card-title-link')).toHaveAttribute('data-opens-side-panel', 'true');
    });

    it('reaches the ranking card body', () => {
      const ranking = { ...item, types: [{ id: RANKING_BLOCK_TYPE_ID, name: 'Ranking block' }] };
      render(<ExploreFeedCard item={ranking} titleOpensSidePanel />);
      expect(screen.getByTestId('ranking-body')).toHaveAttribute('data-opens-side-panel', 'true');
    });

    it('reaches the debate card', () => {
      const debate = { ...item, types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }] };
      render(<ExploreFeedCard item={debate} titleOpensSidePanel />);
      expect(screen.getByTestId('debate-card')).toHaveAttribute('data-opens-side-panel', 'true');
    });

    // The card type this PR added, and the one the note above predicted: on Explore it *replaces*
    // the default rendition, so a claim that did not take this prop would be the only card on the
    // page whose name still navigated away.
    it('reaches the claim card', () => {
      const claim = { ...item, types: [{ id: '96f859ef-a1ca-4b22-9372-c86ad58b694b', name: 'Claim' }] };
      render(<ExploreFeedCard item={claim} titleOpensSidePanel />);
      expect(screen.getByTestId('claim-card')).toHaveAttribute('data-opens-side-panel', 'true');
    });

    it('stays off by default, so the card keeps navigating everywhere else it is used', () => {
      render(<ExploreFeedCard item={item} />);
      expect(screen.getByTestId('card-title-link')).toHaveAttribute('data-opens-side-panel', 'false');
    });
  });
});

it.each(['profile_activity', 'other_gallery'])('inherits list and position from %s through the real card', listId => {
  attribute.mockReset();
  const debateItem = { ...item, types: [{ id: 'fd51f935-2063-4617-be39-7b672b23364c', name: 'Debate' }] };
  render(
    <ActionContextProvider value={{ list_id: listId, item_position: 7 }}>
      <ExploreFeedCard item={debateItem} />
    </ActionContextProvider>
  );
  fireEvent.click(screen.getByText('Record action'));
  expect(attribute).toHaveBeenCalledWith(expect.objectContaining({ list_id: listId, item_position: 7 }));
});

it('lets explicit card list and position override the enclosing gallery', () => {
  attribute.mockReset();
  render(
    <ActionContextProvider value={{ list_id: 'profile_activity', item_position: 7 }}>
      <ExploreFeedCard item={item} listId="ranking_entries" itemPosition={2} />
    </ActionContextProvider>
  );
  fireEvent.click(screen.getByText('Record action'));
  expect(attribute).toHaveBeenCalledWith(expect.objectContaining({ list_id: 'ranking_entries', item_position: 2 }));
});

describe('ExploreFeedCard deferred until near the viewport', () => {
  type Watched = { callback: IntersectionObserverCallback; element: Element | null; observer: IntersectionObserver };
  let watched: Watched[] = [];

  function stubObserver() {
    watched = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class implements Partial<IntersectionObserver> {
        private readonly record: Watched;
        constructor(callback: IntersectionObserverCallback) {
          this.record = { callback, element: null, observer: this as unknown as IntersectionObserver };
          watched.push(this.record);
        }
        observe(element: Element) {
          this.record.element = element;
        }
        unobserve() {}
        disconnect() {
          this.record.element = null;
        }
        takeRecords() {
          return [];
        }
      }
    );
  }

  function bringNear(element: Element) {
    const record = watched.find(w => w.element === element);
    if (!record) throw new Error('placeholder is not observed');
    act(() =>
      record.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], record.observer)
    );
  }

  afterEach(() => vi.unstubAllGlobals());

  it('draws a placeholder, not the card, until the card comes near the viewport', () => {
    stubObserver();
    render(<ExploreFeedCard item={item} deferUntilNearViewport />);

    const placeholder = screen.getByTestId('explore-feed-card-placeholder');
    expect(screen.queryByText('A claim')).toBeNull();

    bringNear(placeholder);

    expect(screen.getByText('A claim')).toBeInTheDocument();
    expect(screen.queryByTestId('explore-feed-card-placeholder')).toBeNull();
  });

  // GEO-3972. Explore's Save to Geo prompt finds the fourth debate by this stamp, drawn or not.
  it('stamps the debate ordinal on the placeholder and then on the card root, with no wrapper', () => {
    stubObserver();
    const { container } = render(<ExploreFeedCard item={item} deferUntilNearViewport debateOrdinal={4} />);

    const placeholder = screen.getByTestId('explore-feed-card-placeholder');
    expect(placeholder).toHaveAttribute('data-explore-debate-ordinal', '4');

    bringNear(placeholder);

    const root = container.firstElementChild;
    expect(root?.tagName).toBe('ARTICLE');
    expect(root).toHaveAttribute('data-explore-debate-ordinal', '4');
  });

  it('stamps nothing without an ordinal', () => {
    const { container } = render(<ExploreFeedCard item={item} />);
    expect(container.querySelector('[data-explore-debate-ordinal]')).toBeNull();
  });

  it('holds a debate at roughly its player height, so the feed below does not move up', () => {
    stubObserver();
    const debateItem: ExploreFeedItem = {
      ...item,
      types: [{ id: 'fd51f935-2063-4617-be39-7b672b23364c', name: 'Debate' }],
    };
    render(<ExploreFeedCard item={debateItem} deferUntilNearViewport />);

    expect(screen.getByTestId('explore-feed-card-placeholder')).toHaveClass('min-h-[600px]');
  });

  it('holds an Explore-look debate at the real card size, by the same width expression and chrome', () => {
    stubObserver();
    const debateItem: ExploreFeedItem = {
      ...item,
      types: [{ id: 'fd51f935-2063-4617-be39-7b672b23364c', name: 'Debate' }],
      debateClaim: { entityId: 'claim-1', name: 'Fast fashion should be discouraged' },
    };
    render(<ExploreFeedCard item={debateItem} look="explore" deferUntilNearViewport />);

    const placeholder = screen.getByTestId('explore-feed-card-placeholder');
    // No fixed minimum height: the old 600/820px floor was taller than the real card on phones.
    expect(placeholder.className).not.toMatch(/min-h-/);
    expect(placeholder.style.getPropertyValue('--explore-media-width')).toBe(EXPLORE_DEBATE_MEDIA_WIDTH);
    expect(placeholder.style.getPropertyValue('--explore-desktop-media-width')).toBe(EXPLORE_DEBATE_DESKTOP_FIT_WIDTH);
    const media = placeholder.querySelector('[data-explore-placeholder-media]');
    expect(media).not.toBeNull();
    for (const name of EXPLORE_DEBATE_MEDIA_BOX_CLASS.split(' ')) expect(media).toHaveClass(name);
    // The claim is laid out under the media in the card's claim type, so a one- or three-line claim
    // holds the lines the real card's heading will take; unseen and out of the accessibility tree.
    const claim = placeholder.querySelector('[data-explore-placeholder-claim]');
    expect(media?.nextElementSibling).toBe(claim);
    expect(claim).toHaveAttribute('aria-hidden', 'true');
    expect(claim).toHaveClass('invisible');
    for (const name of EXPLORE_DEBATE_CLAIM_CLASS_NAME.split(' ')) expect(claim).toHaveClass(name);
    expect(claim?.querySelector('h2')).toHaveTextContent('Fast fashion should be discouraged');
    expect(screen.queryByRole('heading')).toBeNull();
    for (const name of EXPLORE_DEBATE_BELOW_CLAIM_CLASS.split(' ')) {
      expect(claim?.nextElementSibling).toHaveClass(name);
    }
  });

  it('renders the card straight away when nothing can say it is near (no IntersectionObserver)', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<ExploreFeedCard item={item} deferUntilNearViewport />);

    expect(screen.getByText('A claim')).toBeInTheDocument();
  });

  it('renders the card on the first pass when not deferred', () => {
    stubObserver();
    render(<ExploreFeedCard item={item} />);

    expect(screen.getByText('A claim')).toBeInTheDocument();
    expect(screen.queryByTestId('explore-feed-card-placeholder')).toBeNull();
  });

  it('keeps a card that has rendered in full when it is later marked deferred (its index moved down)', () => {
    stubObserver();
    const { rerender } = render(<ExploreFeedCard item={item} />);
    const card = screen.getByText('A claim');

    rerender(<ExploreFeedCard item={item} deferUntilNearViewport />);

    expect(screen.queryByTestId('explore-feed-card-placeholder')).toBeNull();
    expect(screen.getByText('A claim')).toBe(card);
  });

  it('keeps a card that came near the viewport when the defer flag flips back and forth', () => {
    stubObserver();
    const { rerender } = render(<ExploreFeedCard item={item} deferUntilNearViewport />);
    bringNear(screen.getByTestId('explore-feed-card-placeholder'));
    const card = screen.getByText('A claim');

    rerender(<ExploreFeedCard item={item} />);
    rerender(<ExploreFeedCard item={item} deferUntilNearViewport />);

    expect(screen.queryByTestId('explore-feed-card-placeholder')).toBeNull();
    expect(screen.getByText('A claim')).toBe(card);
  });

  it('renders a held-back card in full once it is no longer deferred (its index moved up)', () => {
    stubObserver();
    const { rerender } = render(<ExploreFeedCard item={item} deferUntilNearViewport />);

    rerender(<ExploreFeedCard item={item} />);
    rerender(<ExploreFeedCard item={item} deferUntilNearViewport />);

    expect(screen.getByText('A claim')).toBeInTheDocument();
    expect(screen.queryByTestId('explore-feed-card-placeholder')).toBeNull();
  });
});
