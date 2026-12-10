import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LeftNavDrawerContext } from '~/partials/left-nav/left-nav-drawer-context';

import { ClaimPageLoading } from './claim-page-shell';
import { claimPageOwnsHeadAtom } from '~/atoms';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));

afterEach(cleanup);

// While the page's code loads, its own shell holds its place: the panel, the back row and the lead
// card's skeleton, with the navbar already gone, so nothing moves when the page arrives.
describe('ClaimPageLoading', () => {
  it("draws the page's panel, back row and lead skeleton, and takes the navbar's place", () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <ClaimPageLoading />
      </Provider>
    );
    const page = document.querySelector('[data-claim-page]');
    expect(page).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Back to Explore' })).toBeInTheDocument();
    expect(page!.querySelector('[data-claim-lead-skeleton]')).not.toBeNull();
    expect(store.get(claimPageOwnsHeadAtom)).toBe(true);
  });

  it('opens the phone drawer from the back row, the way to search and Log in on this page', () => {
    const setOpen = vi.fn();
    const triggerRef = React.createRef<HTMLButtonElement>();
    render(
      <Provider store={createStore()}>
        <LeftNavDrawerContext.Provider value={{ open: false, setOpen, triggerRef }}>
          <ClaimPageLoading />
        </LeftNavDrawerContext.Provider>
      </Provider>
    );
    const menu = screen.getByRole('button', { name: 'Open browse menu' });
    expect(menu.closest('[data-claim-back-header]')).not.toBeNull();
    expect(triggerRef.current).toBe(menu);
    fireEvent.click(menu);
    expect(setOpen).toHaveBeenCalledWith(true);
  });
});
