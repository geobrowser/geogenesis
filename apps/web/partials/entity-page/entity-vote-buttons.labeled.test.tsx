import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import type { ReactNode } from 'react';

import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntityVoteButtons } from './entity-vote-buttons';

const SPACE = '41e851610e13a19441c4d980f2f2ce6b';

const mocks = vi.hoisted(() => ({
  optimisticResponse: undefined as 'positive' | 'negative' | undefined,
  counts: { positive: 2, negative: 1 },
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  // `usePrepareOnboarding` reads it to leave a signed-in user's onboarding alone.
  usePrivy: () => ({ authenticated: false }),
  useGeoLogin: () => ({ login: vi.fn() }),
}));

vi.mock('~/core/analytics', () => ({
  downvoted: vi.fn(),
  trackPrivyAuth: vi.fn(),
  upvoted: vi.fn(),
  voteCast: vi.fn(),
}));

vi.mock('~/core/hooks/use-entity-vote', () => ({
  useEntityResponse: () => ({
    submitResponse: vi.fn(),
    submitResponseAsync: vi.fn(),
    optimisticResponse: mocks.optimisticResponse,
    isResponseIndexingDelayed: false,
    isConnected: true,
    personalSpaceId: 'profile-1',
  }),
}));

vi.mock('~/core/hooks/use-smart-account', () => ({ useSmartAccount: () => ({ smartAccount: {} }) }));

vi.mock('~/core/io/queries', () => ({
  getClaimResponseSummaryPage: () => Effect.succeed({ items: [], endCursor: null, hasNextPage: false }),
  getEntityResponseCounts: () => Effect.succeed(mocks.counts),
  getEntityResponders: () => Effect.succeed([]),
  getSpaces: () => Effect.succeed([]),
  getUserEntityResponse: () => Effect.succeed(null),
}));

vi.mock('~/core/io/subgraph/fetch-profile', () => ({ fetchProfilesBySpaceIds: () => Effect.succeed([]) }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({
  usePersonalSpaceId: () => ({ personalSpaceId: 'profile-1', isRegistered: true, isLoading: false }),
}));
vi.mock('~/core/state/pending-personal-space', () => ({ usePendingPersonalSpace: () => ({ isPending: false }) }));
vi.mock('~/core/sync/use-store', () => ({ useQueryEntity: () => ({ entity: null, isLoading: false }) }));
vi.mock('~/partials/entity-page/claim-voter-avatars', () => ({ ClaimResponderAvatars: () => null }));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function inlineButtons() {
  const [up, down] = screen.getAllByRole('button').filter(button => button.className.includes('group/vote'));
  return { up: up!, down: down! };
}

beforeEach(() => {
  mocks.optimisticResponse = undefined;
  mocks.counts = { positive: 2, negative: 1 };
});

afterEach(cleanup);

describe('labeled vote buttons (the Explainer vote card)', () => {
  it('leave every other caller as it was: icon-only 20px thumbs, the same classes', async () => {
    render(<EntityVoteButtons entityId="entity-1" spaceId={SPACE} responseKind="stance" />, { wrapper });
    const { up, down } = inlineButtons();
    expect(up.className).toBe(
      'group/vote relative flex h-5 w-5 items-center justify-center rounded transition-colors after:absolute after:-inset-x-0.5 after:-inset-y-1.5 text-grey-04 hover:text-text'
    );
    expect(up.textContent).toBe('');
    expect(down.textContent).toBe('');
    expect(up.parentElement?.className).toBe('flex items-center text-metadataMedium text-text gap-1');
    // the share stays a bare percentage between the thumbs
    expect(await screen.findByText('67%')).toBeInTheDocument();
  });

  it('show Agree / Disagree beside the thumbs with 44px targets, keeping the share', async () => {
    render(<EntityVoteButtons entityId="entity-1" spaceId={SPACE} responseKind="stance" labeled />, { wrapper });
    const { up, down } = inlineButtons();
    expect(up).toHaveTextContent('Agree');
    expect(down).toHaveTextContent('Disagree');
    for (const b of [up, down]) expect(b).toHaveClass('vote-cta', 'min-h-11', 'min-w-11');
    // narrower padding and gap on phones keep both buttons and the share on one row at 390px
    for (const b of [up, down]) expect(b).toHaveClass('px-4', 'mobile:px-3', 'mobile:gap-1.5');
    expect(await screen.findByText('67% of 3 voters agree')).toBeInTheDocument();
  });

  it('mark the picked side as pressed, which fills it', () => {
    mocks.optimisticResponse = 'positive';
    render(<EntityVoteButtons entityId="entity-1" spaceId={SPACE} responseKind="stance" labeled />, { wrapper });
    const { up, down } = inlineButtons();
    expect(up).toHaveAttribute('aria-pressed', 'true');
    expect(down).toHaveAttribute('aria-pressed', 'false');
    expect(up).toHaveClass('aria-pressed:bg-text', 'aria-pressed:text-white');
  });
});

describe('the labeled share', () => {
  it('reads as a sentence with its base, after the buttons', async () => {
    render(<EntityVoteButtons entityId="entity-1" spaceId={SPACE} responseKind="stance" labeled />, { wrapper });
    const share = await screen.findByText('67% of 3 voters agree');
    expect(inlineButtons().down.compareDocumentPosition(share) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(share).toHaveClass('mobile:basis-full');
  });
});

describe('the labeled share with nobody voting', () => {
  it('says so', async () => {
    mocks.counts = { positive: 0, negative: 0 };
    render(<EntityVoteButtons entityId="entity-1" spaceId={SPACE} responseKind="stance" labeled />, { wrapper });
    expect(await screen.findByText('No votes yet')).toBeInTheDocument();
  });
});
