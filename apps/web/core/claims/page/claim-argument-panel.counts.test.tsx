import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClaimStanceSide } from '~/core/claims/stance/claim-stance-query';
import { refetchPageLists } from '~/core/templates/adapters/use-template-add-publish';

import { ClaimArgumentPanel } from './claim-argument-panel';

const CLAIM = 'cccccccccccccccccccccccccccccccc';
const SPACE = '11111111111111111111111111111111';

const mocks = vi.hoisted(() => ({
  /** What the indexer holds on each side; the list and the counts are read from it. */
  indexed: { supporting: new Set<string>(), opposing: new Set<string>() },
  fetchCounts: vi.fn(),
}));

vi.mock('~/core/sync/use-store', () => ({
  useQueryEntity: () => ({ entity: { id: 'cccccccccccccccccccccccccccccccc', relations: [] }, isLoading: false }),
}));
vi.mock('~/core/templates/adapters/use-viewer-sources', () => ({ useViewerSpaceId: () => null }));
vi.mock('~/core/claims/stance/claim-stance-query', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/claims/stance/claim-stance-query')>()),
  fetchClaimStancePage: async ({ side }: { side: ClaimStanceSide }) => ({
    rows: [...mocks.indexed[side]].map(id => ({ entityId: id, spaceId: '11111111111111111111111111111111', name: id })),
    hasNextPage: false,
    endCursor: null,
  }),
  fetchClaimStanceCounts: mocks.fetchCounts,
}));
vi.mock('~/core/templates/adapters/use-template-add-publish', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/templates/adapters/use-template-add-publish')>()),
  useTemplateAddPublish: () => ({
    add: () => Promise.resolve({ ok: true, id: 'new', spaceId: '11111111111111111111111111111111' }),
    holdAddDraft: () => {},
  }),
}));
vi.mock('~/core/templates/primitives/template-claim-vote', () => ({
  TemplateVoteRows: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./claim-argument-row', async importOriginal => ({
  ...(await importOriginal<typeof import('./claim-argument-row')>()),
  ClaimArgumentRow: ({ target }: { target: { title: string } }) => <p>{target.title}</p>,
}));

let client: QueryClient;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mocks.indexed = { supporting: new Set(['a']), opposing: new Set() };
  mocks.fetchCounts.mockReset();
  mocks.fetchCounts.mockImplementation(async ({ knownIds }: { knownIds: Record<ClaimStanceSide, string[]> }) => {
    const side = (s: ClaimStanceSide) => ({
      incoming: mocks.indexed[s].size,
      overlap: knownIds[s].filter(id => mocks.indexed[s].has(id)).length,
    });
    return { supporting: side('supporting'), opposing: side('opposing') };
  });
  // jsdom has no element scrolling; the panel scrolls its list to the top on a tab switch or an add.
  HTMLElement.prototype.scrollTo = () => {};
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const supportingTab = () => screen.getByRole('tab', { name: /^Supporting claims/ });

/** The page's re-reads after a publish: at once, then 3, 7 and 12 s later (`useTemplateAddPublish`). */
const REFETCH_STEPS = ['0 s', '3 s', '7 s', '12 s'];

describe('ClaimArgumentPanel tab counts with the real stance hooks', () => {
  it.each([0, 1, 2, 3, 4])(
    'counts an add on the tab not showing once at every re-read (indexer catches up at step %i)',
    async catchUpStep => {
      render(
        <QueryClientProvider client={client}>
          <ClaimArgumentPanel claimId={CLAIM} claimName="Claim" spaceId={SPACE} />
        </QueryClientProvider>
      );
      await waitFor(() => expect(supportingTab()).toHaveTextContent(/claims\s*1$/));

      fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Claim' }), { target: { value: 'A new claim' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Add supporting claim' }));
      });
      await waitFor(() => expect(supportingTab()).toHaveTextContent(/claims\s*2$/));
      fireEvent.click(screen.getByRole('tab', { name: /^Opposing claims/ }));

      for (const [step] of REFETCH_STEPS.entries()) {
        if (step === catchUpStep) mocks.indexed.supporting.add('new');
        const calls = mocks.fetchCounts.mock.calls.length;
        await act(async () => {
          await refetchPageLists(client, CLAIM);
          await new Promise(resolve => setTimeout(resolve, 0));
        });
        // One counts request per re-read: the list and the tabs share its key.
        expect(mocks.fetchCounts.mock.calls.length).toBe(calls + 1);
        expect(supportingTab()).toHaveTextContent(/claims\s*2$/);
      }

      fireEvent.click(supportingTab());
      expect(supportingTab()).toHaveTextContent(/claims\s*2$/);
    }
  );

  it("counts someone else's claim indexed before ours as well as ours", async () => {
    render(
      <QueryClientProvider client={client}>
        <ClaimArgumentPanel claimId={CLAIM} claimName="Claim" spaceId={SPACE} />
      </QueryClientProvider>
    );
    await waitFor(() => expect(supportingTab()).toHaveTextContent(/claims\s*1$/));
    fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Claim' }), { target: { value: 'A new claim' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Add supporting claim' }));
    });
    await waitFor(() => expect(supportingTab()).toHaveTextContent(/claims\s*2$/));
    fireEvent.click(screen.getByRole('tab', { name: /^Opposing claims/ }));

    const reread = async () =>
      act(async () => {
        await refetchPageLists(client, CLAIM);
        await new Promise(resolve => setTimeout(resolve, 0));
      });
    mocks.indexed.supporting.add('someone-elses');
    await reread();
    expect(supportingTab()).toHaveTextContent(/claims\s*3$/);
    mocks.indexed.supporting.add('new');
    await reread();
    expect(supportingTab()).toHaveTextContent(/claims\s*3$/);
  });
});
