import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ClaimArgumentPanel, listScrollRoot } from './claim-argument-panel';

const mocks = vi.hoisted(() => ({
  observerOptions: [] as (IntersectionObserverInit | undefined)[],
  resizeCallbacks: [] as (() => void)[],
  counts: { supporting: 1 as number | null, opposing: 0 as number | null },
  add: (() => undefined) as () => Promise<unknown> | undefined,
  extraIds: [] as { list: unknown; counts: unknown }[],
  lastListExtraIds: undefined as unknown,
}));

vi.mock('~/core/claims/stance/use-claim-stance-claims', () => ({
  useClaimStanceClaims: ({ extraIds }: { extraIds?: unknown }) => {
    mocks.lastListExtraIds = extraIds;
    return {
      rows: [{ entityId: 'a', spaceId: 's', name: 'A' }],
      groups: [[{ entityId: 'a', spaceId: 's', name: 'A' }]],
      totalCount: 1,
      hasNextPage: true,
      fetchNextPage: () => {},
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      status: 'success',
      error: null,
      refetch: () => {},
    };
  },
  useClaimStanceCounts: ({ extraIds }: { extraIds?: unknown }) => {
    mocks.extraIds.push({ list: mocks.lastListExtraIds, counts: extraIds });
    return mocks.counts;
  },
}));
vi.mock('~/core/templates/adapters/use-template-add-publish', () => ({
  useTemplateAddPublish: () => ({ add: () => mocks.add(), holdAddDraft: () => {} }),
}));
vi.mock('~/core/templates/primitives/template-claim-vote', () => ({
  TemplateVoteRows: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('./claim-argument-row', async importOriginal => ({
  ...(await importOriginal<typeof import('./claim-argument-row')>()),
  ClaimArgumentRow: ({ target }: { target: { title: string } }) => <p>{target.title}</p>,
}));

beforeEach(() => {
  mocks.observerOptions = [];
  mocks.resizeCallbacks = [];
  mocks.counts = { supporting: 1, opposing: 0 };
  mocks.add = () => undefined;
  mocks.extraIds = [];
  mocks.lastListExtraIds = undefined;
  // jsdom has no element scrolling; the panel scrolls its list to the top on a tab switch or an add.
  HTMLElement.prototype.scrollTo = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        mocks.resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(_callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        mocks.observerOptions.push(options);
      }
      observe() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('listScrollRoot', () => {
  it('is the list while it scrolls inside the panel (desktop), else the viewport (phones)', () => {
    const list = document.createElement('div');
    document.body.append(list);
    list.style.overflowY = 'auto';
    expect(listScrollRoot(list)).toBe(list);
    list.style.overflowY = 'visible';
    expect(listScrollRoot(list)).toBeNull();
    expect(listScrollRoot(null)).toBeNull();
    list.remove();
  });
});

describe('ClaimArgumentPanel', () => {
  it('gives focus back to "+" when the composer closes', () => {
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);

    fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeInTheDocument();

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add a claim' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Add a claim' })).toHaveFocus();
  });

  it('roots the next-page observer on the list when the list is the scroller', () => {
    const getComputedStyle = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation(element =>
      element instanceof HTMLElement && element.id === 'claim-argument-list'
        ? ({ overflowY: 'auto' } as CSSStyleDeclaration)
        : getComputedStyle(element)
    );
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);

    const root = mocks.observerOptions.at(-1)?.root;
    expect(root).toBe(document.getElementById('claim-argument-list'));
    vi.restoreAllMocks();
  });

  it('re-roots the next-page observer when a resize changes where the list scrolls', () => {
    let overflowY = 'auto';
    const getComputedStyle = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation(element =>
      element instanceof HTMLElement && element.id === 'claim-argument-list'
        ? ({ overflowY } as CSSStyleDeclaration)
        : getComputedStyle(element)
    );
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);
    expect(mocks.observerOptions.at(-1)?.root).toBe(document.getElementById('claim-argument-list'));

    // Narrowed past the breakpoint: the list grows with the page, which scrolls.
    overflowY = 'visible';
    act(() => mocks.resizeCallbacks.forEach(callback => callback()));
    expect(mocks.observerOptions.at(-1)?.root).toBeNull();

    overflowY = 'auto';
    act(() => mocks.resizeCallbacks.forEach(callback => callback()));
    expect(mocks.observerOptions.at(-1)?.root).toBe(document.getElementById('claim-argument-list'));
    vi.restoreAllMocks();
  });

  it('keeps what the composer covers out of focus, without claiming the whole page is modal', () => {
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);
    const list = document.getElementById('claim-argument-list') as HTMLElement;
    const tabs = screen.getByRole('tablist');
    expect(list.closest('[inert]')).toBeNull();
    expect(tabs.closest('[inert]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));

    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-modal');
    expect(list.closest('[inert]')).not.toBeNull();
    expect(tabs.closest('[inert]')).not.toBeNull();
    expect(screen.getByRole('dialog').closest('[inert]')).toBeNull();
  });

  it('hands published adds to the list and the counts as one set, and shows the counts as they come', async () => {
    const publishes: ((id: string) => void)[] = [];
    mocks.add = () => new Promise(resolve => publishes.push(id => resolve({ ok: true, id, spaceId: 's' })));
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);
    const addClaim = async (title: string, tab: 'supporting' | 'opposing') => {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(`^${tab}`, 'i') }));
      fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Claim' }), { target: { value: title } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: `Add ${tab} claim` }));
      });
    };

    await addClaim('First new claim', 'supporting');
    // Still publishing: not counted yet.
    expect(mocks.extraIds.at(-1)).toEqual({
      list: { supporting: [], opposing: [] },
      counts: { supporting: [], opposing: [] },
    });
    await act(async () => publishes[0]('first'));
    await addClaim('Second new claim', 'opposing');
    await act(async () => publishes[1]('second'));

    const last = mocks.extraIds.at(-1);
    expect(last?.counts).toEqual({ supporting: ['first'], opposing: ['second'] });
    // The very same object, so the list's totalCount and the tabs share one counts key.
    expect(last?.list).toBe(last?.counts);
    // The tab number is the counts hook's, with nothing added on top.
    expect(screen.getByRole('tab', { name: /^Supporting claims/ })).toHaveTextContent(/claims\s*1$/);
    expect(screen.getByRole('tab', { name: /^Opposing claims/ })).toHaveTextContent(/claims\s*0$/);
  });
});
