import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CommentSection } from './comments-section';
import type { CommentWithReplies } from './types';

const mocks = vi.hoisted(() => ({ comments: [] as CommentWithReplies[] }));

vi.mock('~/core/debates/rematch-panel-context', () => ({ useRematchPanelContext: () => ({}) }));
vi.mock('~/core/hooks/use-comments', () => ({
  useComments: () => ({ comments: mocks.comments, totalCount: mocks.comments.length, isLoading: false }),
}));
vi.mock('~/core/hooks/use-publish-comment', () => ({
  usePublishComment: () => ({ publishComment: vi.fn(), editComment: vi.fn() }),
}));
vi.mock('~/core/hooks/use-personal-space-id', () => ({ usePersonalSpaceId: () => ({ personalSpaceId: null }) }));
vi.mock('~/core/hooks/use-smart-account', () => ({ useSmartAccount: () => ({ smartAccount: null }) }));
vi.mock('~/core/wallet/account-readiness', () => ({ useAccountAddress: () => null }));
vi.mock('~/core/hooks/use-geo-profile', () => ({ useGeoProfile: () => ({ profile: null }) }));
vi.mock('~/core/hooks/use-space-editor-ids', () => ({
  useSpaceRoles: () => ({ editorSpaceIds: new Set(), memberSpaceIds: new Set(), isLoading: false, isError: false }),
}));
vi.mock('~/core/debates/use-debate-votes', () => ({ useDebateVotesByVoter: () => new Map() }));
vi.mock('~/core/governance/use-proposal-comment-attribution', () => ({
  useProposalCommentAttribution: () => new Map(),
}));
vi.mock('~/core/hooks/use-privy-sign-in', () => ({ usePrivySignIn: () => vi.fn() }));
vi.mock('~/partials/entity-page/entity-vote-buttons', () => ({ EntityVoteButtons: () => null }));
vi.mock('~/core/claims/browse/claim-comment-position', () => ({ ClaimCommentPositionBadge: () => null }));
vi.mock('~/core/state/editor/markdown-render', () => ({ renderMarkdownDocument: (text: string) => text }));

function comment(id: string, flag?: CommentWithReplies['flag']): CommentWithReplies {
  return {
    id,
    name: id,
    markdownContent: `note of ${id}`,
    targetEntityId: 'claim-1',
    targetSpaceId: 'space-1',
    replyToCommentId: null,
    replyToCommentSpaceId: null,
    author: { spaceId: `author-${id}`, address: `0x${id}`, name: `Author ${id}`, avatarUrl: null },
    createdAt: '2026-12-01T00:00:00.000Z',
    spaceId: `author-${id}`,
    resolved: false,
    replies: [],
    ...(flag ? { flag } : {}),
  };
}

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CommentSection entityId="claim-1" spaceId="space-1" title="Comments" defaultSortOrder="newest" />
    </QueryClientProvider>
  );
}

describe('CommentItem flags', () => {
  afterEach(() => {
    cleanup();
    mocks.comments = [];
  });

  it('shows a flag’s stance, quote and page link, with its note as the body', () => {
    mocks.comments = [
      comment('flag', {
        quote: 'wages rose 10% last year',
        url: 'https://news.example.com/story?id=7',
        pageTitle: 'Wages rose last year',
        stance: 'Dispute',
      }),
    ];
    renderSection();

    expect(screen.getByText('Dispute')).toBeInTheDocument();
    // Amber, not the red of the Disagree badge.
    expect(screen.getByText('Dispute')).toHaveClass('bg-orange/15');
    expect(screen.getByText('wages rose 10% last year').tagName).toBe('BLOCKQUOTE');
    const link = screen.getByRole('link', { name: 'Wages rose last year' });
    expect(link).toHaveAttribute('href', 'https://news.example.com/story?id=7');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link.parentElement).toHaveTextContent('on Wages rose last year');
    expect(screen.getByText('note of flag')).toBeInTheDocument();
  });

  it('names the page by its host when it has no title', () => {
    mocks.comments = [
      comment('flag', { quote: 'q', url: 'https://www.news.example.com/a', pageTitle: null, stance: 'Context' }),
    ];
    renderSection();

    expect(screen.getByText('Context')).toBeInTheDocument();
    expect(screen.getByText('Context')).toHaveClass('bg-grey-01');
    expect(screen.getByRole('link', { name: 'news.example.com' })).toHaveAttribute(
      'href',
      'https://www.news.example.com/a'
    );
  });

  it('shows a plain comment without any of it', () => {
    mocks.comments = [comment('plain')];
    const { container } = renderSection();

    expect(container.querySelector('blockquote')).toBeNull();
    expect(screen.queryByText('Dispute')).toBeNull();
    expect(screen.queryByText('Context')).toBeNull();
  });
});
