import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ClaimArgumentPanel, listScrollRoot } from './claim-argument-panel';

const mocks = vi.hoisted(() => ({
  observerOptions: [] as (IntersectionObserverInit | undefined)[],
}));

vi.mock('~/core/claims/stance/use-claim-stance-claims', () => ({
  useClaimStanceClaims: () => ({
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
  }),
  useClaimStanceCounts: () => ({ supporting: 1, opposing: 0 }),
}));
vi.mock('~/core/templates/adapters/use-template-add-publish', () => ({
  useTemplateAddPublish: () => ({ add: () => undefined, holdAddDraft: () => {} }),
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
});
