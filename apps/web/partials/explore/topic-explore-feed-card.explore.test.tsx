import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import type React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExploreFeedItem } from '~/core/explore/explore-card-item';
import type { Profile } from '~/core/types';
import { NavUtils } from '~/core/utils/utils';

import { TopicExploreFeedCardArticle } from './topic-explore-feed-card';

// GEO-3969: the topic card under `look="explore"`. Today's card has its own suite
// (topic-explore-feed-card.test.tsx); this one covers the redesign's anatomy, the near-viewport
// gate on the followers read, and the followers pill's states (none, a few, many, still loading).

const mocks = vi.hoisted(() => ({
  nearViewport: false,
  followers: null as { count: number; ids: string[] } | null,
  followersEnabled: [] as boolean[],
  profiles: new Map<string, Profile>(),
  profilesLoading: false,
  profileCalls: [] as Array<{ ids: string[]; enabled: boolean }>,
  shareProps: [] as Array<Record<string, unknown>>,
  openComments: vi.fn(),
  openSidePanel: vi.fn(),
}));

vi.mock('~/core/hooks/use-near-viewport', () => ({
  useNearViewport: () => ({ ref: () => {}, nearViewport: mocks.nearViewport }),
}));

vi.mock('~/core/follows/use-follower-count', () => ({
  useTopicFollowerCount: () => null,
  useFollowers: (_id: string, { enabled = true }: { enabled?: boolean } = {}) => {
    mocks.followersEnabled.push(enabled);
    return enabled ? mocks.followers : null;
  },
}));

vi.mock('~/core/hooks/use-profiles-by-space-ids', () => ({
  useProfilesBySpaceIds: (ids: string[] = [], enabled = true) => {
    mocks.profileCalls.push({ ids, enabled });
    return { profilesBySpaceId: mocks.profiles, isLoading: enabled && ids.length > 0 && mocks.profilesLoading };
  },
}));

vi.mock('~/core/hooks/use-comment-count', () => ({
  useCommentCount: (_id: string, seed: number) => seed,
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

vi.mock('~/core/follows/follow-button', () => ({
  FollowButton: ({ variant, target }: { variant?: string; target: { kind: string; id: string } }) => (
    <button type="button" data-variant={variant} data-kind={target.kind} data-id={target.id}>
      Follow
    </button>
  ),
}));

vi.mock('~/core/hooks/use-entity-side-panel', () => ({
  useEntitySidePanel: () => ({ openSidePanel: mocks.openSidePanel }),
}));

vi.mock('~/design-system/avatar', () => ({
  Avatar: ({ avatarUrl, value }: { avatarUrl?: string | null; value?: string }) => (
    <span data-testid="face" data-value={value} data-url={avatarUrl ?? ''} />
  ),
}));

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

const TOPIC_ID = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6';

const item = (overrides: Partial<ExploreFeedItem> = {}): ExploreFeedItem => ({
  entityId: TOPIC_ID,
  spaceId: 'space-1',
  spaceName: 'World affairs',
  spaceImage: null,
  types: [{ id: 'topic-type', name: 'Topic' }],
  createdAtSec: 0,
  title: 'Wars & conflicts',
  description: 'Armed conflicts, ceasefires and the diplomacy around them.',
  imageUrl: null,
  recordingUrls: [],
  debateVideoUrls: [],
  debateClaim: null,
  commentCount: 32,
  isMemberOrEditor: false,
  hasPendingMembershipRequest: false,
  ...overrides,
});

const profile = (id: string): Profile => ({ id, spaceId: id, name: id, avatarUrl: `ipfs://${id}` }) as Profile;

function renderCard(props: Partial<React.ComponentProps<typeof TopicExploreFeedCardArticle>> = {}) {
  return render(<TopicExploreFeedCardArticle item={item()} counts={null} look="explore" {...props} />);
}

const followersPill = (container: HTMLElement) => container.querySelector('[data-topic-followers]');

beforeEach(() => {
  mocks.nearViewport = true;
  mocks.followers = null;
  mocks.followersEnabled = [];
  mocks.profiles = new Map();
  mocks.profilesLoading = false;
  mocks.profileCalls = [];
  mocks.shareProps = [];
  mocks.openComments.mockReset();
  mocks.openSidePanel.mockReset();
});

afterEach(cleanup);

describe('TopicExploreFeedCardArticle look="explore"', () => {
  it('draws the Topic badge, + Follow, the title and the description, and no votes', () => {
    const { container } = renderCard();

    const header = container.querySelector('[data-explore-card-header]') as HTMLElement;
    expect(within(header).getByText('Topic')).toBeInTheDocument();
    expect(within(header).getByRole('button', { name: 'Follow' })).toHaveAttribute('data-variant', 'pill');
    expect(within(header).getByRole('button', { name: 'Follow' })).toHaveAttribute('data-kind', 'topic');
    expect(screen.getByRole('heading', { level: 2, name: 'Wars & conflicts' })).toBeInTheDocument();
    expect(screen.getByText(/Armed conflicts/)).toHaveClass('line-clamp-3');
    expect(screen.queryByRole('button', { name: /agree/i })).not.toBeInTheDocument();
    // Not today's card: no meta row, and the shell's frame.
    expect(container.querySelector('[data-explore-topic-card]')).toHaveClass('rounded-[24px]');
  });

  it('draws no description paragraph when the topic has none', () => {
    const { container } = renderCard({ item: item({ description: '   ' }) });

    expect(container.querySelector('p')).toBeNull();
  });

  it('opens the topic page from the whole card, not the side panel', () => {
    renderCard({ titleOpensSidePanel: true });

    const link = screen.getByRole('link', { name: 'Wars & conflicts' });
    expect(link).toHaveAttribute('href', NavUtils.toEntity('space-1', TOPIC_ID));
    expect(link).toHaveClass('after:absolute', 'after:inset-0');
    fireEvent.click(link);
    expect(mocks.openSidePanel).not.toHaveBeenCalled();
  });

  it('leads the footer with comments, then share, and opens each for the topic', () => {
    renderCard();

    const comments = screen.getByRole('button', { name: '32 comments' });
    const share = screen.getByRole('button', { name: 'Share topic' });
    expect(comments.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(comments);
    expect(mocks.openComments).toHaveBeenCalledWith(TOPIC_ID, 'space-1', 'topic');

    fireEvent.click(share);
    expect(screen.getByRole('dialog', { name: 'Share topic' })).toBeInTheDocument();
    expect(mocks.shareProps.at(-1)).toMatchObject({
      kind: 'topic',
      entityId: TOPIC_ID,
      spaceId: 'space-1',
      title: 'Wars & conflicts',
    });
  });

  it('reads no followers or faces until the card is near the viewport', () => {
    mocks.nearViewport = false;
    mocks.followers = { count: 400, ids: ['p1', 'p2', 'p3', 'p4', 'p5'] };
    const { container } = renderCard();

    expect(mocks.followersEnabled).not.toContain(true);
    expect(mocks.profileCalls.every(call => !call.enabled)).toBe(true);
    expect(followersPill(container)).toBeNull();
  });

  it('shows four faces and "+N" for the rest', () => {
    mocks.followers = { count: 400, ids: ['p1', 'p2', 'p3', 'p4', 'p5'] };
    mocks.profiles = new Map(['p1', 'p2', 'p3', 'p4'].map(id => [id, profile(id)]));
    const { container } = renderCard();

    const pill = followersPill(container) as HTMLElement;
    expect(
      within(pill)
        .getAllByTestId('face')
        .map(face => face.dataset.value)
    ).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(within(pill).getAllByTestId('face')[0]).toHaveAttribute('data-url', 'ipfs://p1');
    expect(pill).toHaveTextContent('+396');
    expect(within(pill).getByText('400 followers')).toHaveClass('sr-only');
    expect(pill).toHaveClass('min-w-[128px]');
    // Only the faces drawn are asked for.
    expect(mocks.profileCalls.at(-1)).toEqual({ ids: ['p1', 'p2', 'p3', 'p4'], enabled: true });
  });

  it('shows no "+0" when every follower has a face', () => {
    mocks.followers = { count: 2, ids: ['p1', 'p2'] };
    const { container } = renderCard();

    const pill = followersPill(container) as HTMLElement;
    expect(within(pill).getAllByTestId('face')).toHaveLength(2);
    expect(pill).not.toHaveTextContent('+');
    expect(pill).not.toHaveClass('min-w-[128px]');
    expect(within(pill).getByText('2 followers')).toBeInTheDocument();
  });

  it('draws no pill for a topic nobody follows', () => {
    mocks.followers = { count: 0, ids: [] };
    const { container } = renderCard();

    expect(followersPill(container)).toBeNull();
  });

  it('waits for the faces before drawing the pill', () => {
    mocks.followers = { count: 12, ids: ['p1', 'p2', 'p3', 'p4'] };
    mocks.profilesLoading = true;
    const { container } = renderCard();

    expect(followersPill(container)).toBeNull();
  });

  // Review round 1: following put the viewer's face first, whose profile wasn't loaded, and the pill
  // blinked out for that round trip.
  it('keeps the last faces up while new ones load, then swaps', () => {
    mocks.followers = { count: 12, ids: ['p1', 'p2', 'p3', 'p4', 'p5'] };
    mocks.profiles = new Map(['p1', 'p2', 'p3', 'p4'].map(id => [id, profile(id)]));
    const { container, rerender } = renderCard();
    // A fresh element each time: React skips a rerender handed the same element.
    const card = () => <TopicExploreFeedCardArticle item={item()} counts={null} look="explore" />;

    mocks.followers = { count: 13, ids: ['me', 'p1', 'p2', 'p3', 'p4', 'p5'] };
    mocks.profilesLoading = true;
    rerender(card());
    let pill = followersPill(container) as HTMLElement;
    expect(
      within(pill)
        .getAllByTestId('face')
        .map(face => face.dataset.value)
    ).toEqual(['p1', 'p2', 'p3', 'p4']);
    expect(pill).toHaveTextContent('+8');

    mocks.profilesLoading = false;
    mocks.profiles = new Map(['me', 'p1', 'p2', 'p3'].map(id => [id, profile(id)]));
    rerender(card());
    pill = followersPill(container) as HTMLElement;
    expect(
      within(pill)
        .getAllByTestId('face')
        .map(face => face.dataset.value)
    ).toEqual(['me', 'p1', 'p2', 'p3']);
    expect(pill).toHaveTextContent('+9');
    expect(within(pill).getByText('13 followers')).toBeInTheDocument();

    mocks.followers = { count: 0, ids: [] };
    rerender(card());
    expect(followersPill(container)).toBeNull();
  });

  // Review round 1: the header and footer rows sat over the stretched link and swallowed clicks on
  // their gaps and on the followers pill.
  it('lets clicks outside the buttons through the header and footer to the link', () => {
    mocks.followers = { count: 2, ids: ['p1', 'p2'] };
    const { container } = renderCard();

    const header = container.querySelector('[data-explore-card-header]') as HTMLElement;
    const footer = followersPill(container)?.parentElement as HTMLElement;
    for (const row of [header, footer]) {
      expect(row).toHaveClass('pointer-events-none', '[&_button]:pointer-events-auto', 'z-[1]');
    }
    expect(screen.getByRole('link', { name: 'Wars & conflicts' })).toHaveClass(
      'after:rounded-[24px]',
      'md:after:rounded-[20px]'
    );
    expect(followersPill(container)).toHaveClass('pointer-coarse:min-h-11');
  });
});
