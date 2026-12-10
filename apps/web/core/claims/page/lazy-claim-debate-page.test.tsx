import { act, cleanup, render } from '@testing-library/react';

import * as React from 'react';

import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { resetAppHydratedForTests } from '~/core/hooks/use-app-hydrated';

import { ClaimDebatePage } from './lazy-claim-debate-page';

const search = vi.hoisted(() => ({ current: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search.current),
}));
const debateReads = vi.hoisted(() => [] as Array<[string, boolean]>);
vi.mock('~/core/debates/hooks', () => ({
  useDebate: (id: string, enabled: boolean) => {
    debateReads.push([id, enabled]);
    return { data: undefined };
  },
}));
const preloads = vi.hoisted(() => [] as unknown[][]);
vi.mock('react-dom', async importOriginal => ({
  ...(await importOriginal<typeof import('react-dom')>()),
  preload: (...args: unknown[]) => preloads.push(args),
}));
const pageReads = vi.hoisted(() => [] as unknown[]);
vi.mock('./use-claim-debate-page-data', () => ({
  useClaimDebatePageData: (args: unknown) => {
    pageReads.push(args);
    return { title: 'A claim' };
  },
}));
vi.mock('./claim-debate-page', () => ({
  ClaimDebatePage: ({ claimId }: { claimId: string }) => <div data-testid="claim-page">{claimId}</div>,
}));

afterEach(() => {
  cleanup();
  resetAppHydratedForTests();
  search.current = '';
  debateReads.length = 0;
  pageReads.length = 0;
  preloads.length = 0;
});

describe('lazy ClaimDebatePage', () => {
  // Nothing the server sent can be swapped for a fallback: the server and hydration draw the shell.
  it('hydrates its loading shell, with the claim, then draws the page', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<ClaimDebatePage claimId="c" spaceId="s" />);
    expect(container.querySelector('[data-claim-page]')).not.toBeNull();
    expect(container.textContent).toContain('A claim');
    document.body.appendChild(container);
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, <ClaimDebatePage claimId="c" spaceId="s" />, { onRecoverableError: recoverable });
    });
    await vi.waitFor(() => expect(container.querySelector('[data-testid="claim-page"]')).not.toBeNull());
    expect(recoverable).not.toHaveBeenCalled();
    act(() => root?.unmount());
    container.remove();
  });

  // The reads start with the route, beside the chunk, not once the page's code has arrived.
  it("starts the claim's reads, and a linked debate's, before the page loads", () => {
    search.current = 'debate=lead';
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    expect(pageReads[0]).toEqual({ claimId: 'c', spaceId: 's', requestedDebateId: 'lead' });
    expect(debateReads).toContainEqual(['lead', true]);
    expect(preloads).toContainEqual([
      expect.stringMatching(/lead.*speaker_still_slot_1/),
      { as: 'image', fetchPriority: 'high' },
    ]);
    expect(preloads).toContainEqual([
      expect.stringMatching(/lead.*speaker_still_slot_2/),
      { as: 'image', fetchPriority: 'high' },
    ]);
  });

  it('reads no debate up front when the link names none', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    expect(debateReads.every(([, enabled]) => !enabled)).toBe(true);
    expect(preloads).toEqual([]);
  });
});
