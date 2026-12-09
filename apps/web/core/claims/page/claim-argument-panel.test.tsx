import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ClaimArgumentPanel, PLUS_CLEARS_LAUNCHER_CLASS, composerRevealOffset } from './claim-argument-panel';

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

describe('composerRevealOffset', () => {
  // A 390x844 phone: the sticky "← Explorer" header ends at 90 (44px navbar + 46px header).
  it('scrolls the panel up under the header when it is mostly below the fold', () => {
    expect(composerRevealOffset({ top: 900, bottom: 1500, height: 600 }, 90, 844)).toBe(810);
  });

  it('scrolls the panel back down when it has gone mostly above the header', () => {
    expect(composerRevealOffset({ top: -500, bottom: 100, height: 600 }, 90, 844)).toBe(-590);
  });

  it('leaves the page alone when enough of the panel shows', () => {
    expect(composerRevealOffset({ top: 200, bottom: 800, height: 600 }, 90, 844)).toBeNull();
    // Desktop: the panel beside the debate, its top under the header and its bottom near the fold.
    expect(composerRevealOffset({ top: 130, bottom: 907, height: 777 }, 130, 900)).toBeNull();
    expect(composerRevealOffset({ top: 94, bottom: 871, height: 777 }, 54, 900, { top: 405, bottom: 851 })).toBeNull();
  });

  // A 1366x650 laptop window: the panel beside the debate is taller than the window, and its foot,
  // where the form sits, ended at 758 (preview, 8 Dec).
  it('scrolls on until the form ends at the fold when the panel is taller than the window', () => {
    expect(composerRevealOffset({ top: 92, bottom: 833, height: 741 }, 54, 650, { top: 369, bottom: 813 })).toBe(163);
  });

  it('never scrolls the top of the form under the header', () => {
    expect(composerRevealOffset({ top: 92, bottom: 833, height: 741 }, 54, 400, { top: 200, bottom: 813 })).toBe(146);
  });
});

describe('ClaimArgumentPanel', () => {
  it('brings the panel into view and focuses the claim field when "+" opens the composer', () => {
    const scrollBy = vi.fn();
    vi.stubGlobal('scrollBy', scrollBy);
    vi.stubGlobal('innerHeight', 844);
    render(
      <section data-claim-page="">
        <header data-claim-back-header="" />
        <ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />
      </section>
    );
    const header = document.querySelector('[data-claim-back-header]') as HTMLElement;
    const panel = screen.getByRole('region', { name: 'Claims about this debate' });
    vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ bottom: 90 } as DOMRect);
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ top: 900, bottom: 1500, height: 600 } as DOMRect);

    fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));

    expect(scrollBy).toHaveBeenCalledWith({ top: 810, behavior: 'instant' });
    expect(screen.getByRole('textbox', { name: 'Claim' })).toHaveFocus();
    vi.restoreAllMocks();
  });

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

  // Phones: the panel's corner can reach the screen's bottom-right, where the assistant launcher
  // floats; "+" stops above it (parity pass 2: it sat on the sparkle button at 390x844).
  it('keeps "+" above the assistant launcher on phones', () => {
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);
    const plus = screen.getByRole('button', { name: 'Add a claim' });
    expect(plus).toHaveClass('sticky', 'bottom-[19px]', PLUS_CLEARS_LAUNCHER_CLASS);
    expect(PLUS_CLEARS_LAUNCHER_CLASS).toContain('var(--app-bottom-inset,0px)');
  });

  // The prototype's `.composer-actions button`: 24px pill corners (the theme has no rounded-3xl).
  it("draws the composer's Cancel and Add buttons as pills", () => {
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a claim' }));
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveClass('rounded-[24px]', 'text-[15px]', 'font-medium');
    expect(screen.getByRole('button', { name: 'Add supporting claim' })).toHaveClass('rounded-[24px]');
    // `.composer-field :is(input,textarea)`: 12px, not the theme's rounded-xl (16px here).
    expect(screen.getByRole('textbox', { name: 'Claim' })).toHaveClass('rounded-[12px]');
    expect(screen.getByRole('textbox', { name: /Context note/ })).toHaveClass('rounded-[12px]');
  });

  it('roots the next-page observer on the list, which scrolls inside the panel at every width', () => {
    render(<ClaimArgumentPanel claimId="c" claimName="Claim" spaceId="s" />);
    expect(mocks.observerOptions.at(-1)?.root).toBe(document.getElementById('claim-argument-list'));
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
