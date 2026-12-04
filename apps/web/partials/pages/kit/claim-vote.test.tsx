import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Effect } from 'effect';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import type { ClaimInfo, Row } from '~/core/pages/geo';
import { compile } from '~/core/pages/markdoc/compile';
import { validateStatic, validateTree } from '~/core/pages/runtime/validate';
import { clearLocalVotes, readLocalVotes } from '~/core/state/local-votes';
import { closeSaveVotesPrompt, readSaveVotesPrompt } from '~/core/state/save-votes-prompt';

import { RenderPage } from '../render-page';

const S = '5'.repeat(32);
const MOTION = '1'.repeat(32);

const mocks = vi.hoisted(() => ({
  connected: false,
  submitted: [] as string[],
  claim: 'claim' as 'claim' | 'entity' | 'missing',
  resetOptimistic: () => undefined as void,
}));

const row = (id: string, name: string): Row => ({
  id,
  name,
  spaceIds: [S],
  types: [],
  values: {},
  valuesById: {},
  relations: {},
  relationsById: {},
  fieldNames: {},
});
const motion: ClaimInfo = {
  id: MOTION,
  statement: 'Governments should limit datacenter growth',
  description: null,
  spaceIds: [S],
  isClaim: true,
  topics: [],
  sources: [],
  supporting: [1, 2, 3].map(i => ({ id: 'a'.repeat(31) + i, name: `for ${i}` })),
  opposing: [1, 2].map(i => ({ id: 'b'.repeat(31) + i, name: `against ${i}` })),
  supports: [],
  opposes: [],
  row: row(MOTION, 'Governments should limit datacenter growth'),
};

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/space/s/e',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('~/core/pages/geo', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/pages/geo')>()),
  runQuery: async () => [],
  getClaim: async () =>
    mocks.claim === 'missing' ? null : mocks.claim === 'entity' ? { ...motion, isClaim: false } : motion,
  searchEntities: async () => [],
  getEntities: async (ids: string[]) => new Map(ids.map(e => [e, row(e, 'x')])),
  getSpaces: async (ids: string[]) =>
    new Map(ids.map(s => [s, { id: s, name: 'AI', type: 'COMMUNITY', description: null, pageId: null }])),
}));

// the app's vote path, as entity-vote-buttons.local.test.tsx mocks it
vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: true, authenticated: mocks.connected }),
  useGeoLogin: () => ({ login: vi.fn() }),
}));
vi.mock('~/core/analytics', () => ({
  downvoted: vi.fn(),
  trackPrivyAuth: vi.fn(),
  upvoted: vi.fn(),
  voteCast: vi.fn(),
}));
vi.mock('~/core/state/status-bar-store', () => ({ useReportError: () => vi.fn() }));
vi.mock('~/core/hooks/use-entity-vote', async () => {
  const R = await import('react');
  // optimistic like the real hook, and shared by every caller as the real one is (through the query cache)
  let optimistic: 'positive' | 'negative' | null | undefined;
  const listeners = new Set<() => void>();
  const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
  mocks.resetOptimistic = () => void (optimistic = undefined);
  return {
    useEntityResponse: () => {
      R.useSyncExternalStore(subscribe, () => optimistic);
      return {
        submitResponse: (d: 'positive' | 'negative' | 'clear') => {
          mocks.submitted.push(d);
          optimistic = d === 'clear' ? null : d;
          listeners.forEach(l => l());
        },
        submitResponseAsync: vi.fn(),
        optimisticResponse: optimistic,
        isSubmittingResponse: false,
        isResponseIndexingDelayed: false,
        isConnected: mocks.connected,
        personalSpaceId: mocks.connected ? 'f'.repeat(32) : null,
      };
    },
  };
});
vi.mock('~/core/hooks/use-smart-account', () => ({
  useSmartAccount: () => ({
    smartAccount: mocks.connected ? { account: { address: '0x0000000000000000000000000000000000000001' } } : null,
  }),
}));
vi.mock('~/core/hooks/use-personal-space-id', () => ({
  usePersonalSpaceId: () => ({ personalSpaceId: null, isRegistered: false, isLoading: false }),
}));
vi.mock('~/core/state/pending-personal-space', () => ({ usePendingPersonalSpace: () => ({ isPending: false }) }));
vi.mock('~/core/io/queries', () => ({
  getClaimResponseSummaryPage: () => Effect.succeed({ items: [], endCursor: null, hasNextPage: false }),
  getEntityResponseCounts: () => Effect.succeed({ positive: 2, negative: 1 }),
  getEntityResponders: () => Effect.succeed([]),
  getSpaces: () => Effect.succeed([]),
  getUserEntityResponse: () => Effect.succeed(null),
}));
vi.mock('~/core/io/subgraph/fetch-profile', () => ({ fetchProfilesBySpaceIds: () => Effect.succeed([]) }));
vi.mock('~/core/responses/replay-viewer-response', () => ({ readViewerResponseForReplay: async () => null }));
vi.mock('~/core/sync/use-store', () => ({
  useQueryEntity: () => ({
    entity: {
      id: MOTION,
      name: 'Governments should limit datacenter growth',
      values: [],
      relations: [
        { isDeleted: false, spaceId: S, type: { id: SystemIds.TYPES_PROPERTY }, toEntity: { id: CLAIM_TYPE_ID } },
      ],
    },
    isLoading: false,
  }),
}));
vi.mock('~/partials/entity-page/claim-voter-avatars', () => ({ ClaimResponderAvatars: () => null }));

const page = `---
title: Vote
links:
  motion: graph://claim/${MOTION}
---

{% claim-vote "@motion" /%}

{% claim-card "@motion" /%}
`;

function renderPage(draft = false, source = page) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <JotaiProvider store={createStore()}>
      <QueryClientProvider client={client}>
        <RenderPage doc={compile(source).doc} draft={draft} />
      </QueryClientProvider>
    </JotaiProvider>
  );
}
// the vote module is a lazy chunk with the app's account hooks behind it: slow to import under a full parallel run
const LAZY = { timeout: 10_000 };
const card = () => document.querySelector('.g-vote') as HTMLElement;
const thumbs = () => [...card().querySelectorAll('button')].filter(b => b.className.includes('group/vote'));

// import the lazy vote chunks once, so no single test pays for them
beforeAll(() => Promise.all([import('./ClaimVote'), import('./SplitVotes')]), 60_000);

beforeEach(() => {
  mocks.connected = false;
  mocks.submitted = [];
  mocks.claim = 'claim';
  mocks.resetOptimistic();
  clearLocalVotes();
  closeSaveVotesPrompt();
  window.sessionStorage.clear();
});
afterEach(cleanup);

describe('claim-vote', () => {
  it('compiles to a ClaimVote node with the claim id', () => {
    const { doc, errors } = compile(page);
    expect(errors).toEqual([]);
    expect(doc.tree.children?.[0]).toMatchObject({ type: 'ClaimVote', props: { claim: MOTION } });
  });

  it('needs a claim', () => {
    const { errors } = validateStatic({ tree: { type: 'Page', children: [{ type: 'ClaimVote', props: {} }] } });
    expect(errors.some(e => e.path.endsWith('.claim'))).toBe(true);
  });

  it('online, errors when the claim is missing or not typed Claim', async () => {
    const doc = compile(page).doc;
    expect((await validateTree(doc)).errors).toEqual([]);
    mocks.claim = 'entity';
    expect((await validateTree(doc)).errors.map(e => e.message).join()).toMatch(
      /not typed Claim, so it cannot be voted on/
    );
    mocks.claim = 'missing';
    expect((await validateTree(doc)).errors.map(e => e.message).join()).toMatch(/does not exist/);
  });

  it('shows the statement, its argument counts and the agree share', async () => {
    renderPage();
    await screen.findByText('67% of 3 voters agree', undefined, LAZY);
    expect(card()).toHaveTextContent('Governments should limit datacenter growth');
    expect(card()).toHaveTextContent('3 supporting · 2 opposing arguments');
    expect(thumbs()).toHaveLength(2);
  });

  it('signed out, keeps the vote on this device and offers to save it, as the claim page does', async () => {
    renderPage();
    await screen.findByText('67% of 3 voters agree', undefined, LAZY);
    fireEvent.click(thumbs()[0]);
    expect(readLocalVotes().votes).toMatchObject([{ entityId: MOTION, responseKind: 'stance', direction: 'positive' }]);
    expect(readSaveVotesPrompt()).toBe('threshold');
    expect(thumbs()[0]).toHaveAttribute('aria-label', 'Only on this device. Save it to count.');
    expect(screen.getByText('67% of 3 voters agree')).toBeInTheDocument(); // a device vote doesn't count until saved
  });

  it('signed in, a vote moves the agree share; argument counts (stanceCount) stay as they were', async () => {
    mocks.connected = true;
    renderPage();
    await screen.findByText('67% of 3 voters agree', undefined, LAZY);
    await act(async () => fireEvent.click(thumbs()[0]));
    expect(mocks.submitted).toEqual(['positive']);
    expect(await screen.findByText('75% of 4 voters agree')).toBeInTheDocument(); // 3 of 4
    // votes are responses, not Supports/Opposes relations: the claim card's numbers don't move
    expect(card()).toHaveTextContent('3 supporting · 2 opposing arguments');
    expect(document.querySelector('.g-claim')).toHaveTextContent('3 supporting · 2 opposing');
  });

  it('is inert in the editor preview', async () => {
    renderPage(true);
    await screen.findByText('Preview: votes work on the published page.', undefined, LAZY);
    expect(thumbs()).toHaveLength(0);
    expect(card().querySelector('button')).toBeNull();
  });
});

describe('split count="votes"', () => {
  const both = `---
title: Both
links:
  motion: graph://claim/${MOTION}
---

{% split "@motion" /%}

{% split "@motion" count="votes" margin=true /%}

{% claim-vote "@motion" /%}
`;
  const bar = (name: string) => screen.findByRole('img', { name }, LAZY);

  it('reads the response counts, captioned as reader votes', async () => {
    renderPage(false, both);
    const votes = await bar('2 agree, 1 disagree (reader votes)');
    expect(votes.closest('figure')).toHaveTextContent('Agree ahead by 1 vote');
    expect(votes.closest('figure')?.querySelector('figcaption')).toHaveTextContent('Reader votes');
  });

  it('moves with a vote in the claim-vote card, in the same render; the argument split does not', async () => {
    mocks.connected = true;
    renderPage(false, both);
    await bar('2 agree, 1 disagree (reader votes)');
    await screen.findByText('67% of 3 voters agree', undefined, LAZY);
    await act(async () => fireEvent.click(thumbs()[0]));
    expect(await bar('3 agree, 1 disagree (reader votes)')).toBeInTheDocument();
    expect(screen.getByText('75% of 4 voters agree')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '3 supporting, 2 opposing (arguments filed in geo)' })).toBeInTheDocument();
  });

  it('does not count a signed-out device vote, as the card does not', async () => {
    renderPage(false, both);
    await bar('2 agree, 1 disagree (reader votes)');
    await screen.findByText('67% of 3 voters agree', undefined, LAZY);
    fireEvent.click(thumbs()[0]);
    expect(screen.getByRole('img', { name: '2 agree, 1 disagree (reader votes)' })).toBeInTheDocument();
  });
});
