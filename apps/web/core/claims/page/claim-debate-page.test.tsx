import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClaimDebatePage } from './claim-debate-page';
import { claimPageOwnsHeadAtom } from '~/atoms';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, back: () => {} }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('./use-claim-debate-page-data', () => ({
  useClaimDebatePageData: () => ({ title: 'A claim', left: null, isLeftMissing: true }),
  arrivalStartAt: () => null,
}));
vi.mock('./claim-argument-panel', () => ({ ClaimArgumentPanel: () => null }));
vi.mock('~/partials/explore/explore-feed-card', () => ({ ExploreFeedCard: () => null }));

afterEach(cleanup);

describe('ClaimDebatePage', () => {
  it('sticks the "← Explorer" header under the app head, which this page sets to 0', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const header = screen.getByRole('button', { name: 'Back to Explorer' }).closest('header') as HTMLElement;
    expect(header).toHaveClass('sticky', 'top-[var(--app-head-height,44px)]');
    expect(header.closest('[data-claim-page]')).toHaveClass('[--app-head-height:0px]');
  });

  it("takes the navbar's place while mounted, so the page has one head", () => {
    const store = createStore();
    const view = render(
      <Provider store={store}>
        <ClaimDebatePage claimId="c" spaceId="s" />
      </Provider>
    );
    expect(store.get(claimPageOwnsHeadAtom)).toBe(true);
    view.unmount();
    expect(store.get(claimPageOwnsHeadAtom)).toBe(false);
  });
});
