import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ClaimDebatePage } from './claim-debate-page';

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
  it('sticks the "← Explorer" header under the app head, not at the top where the navbar covers it', () => {
    render(<ClaimDebatePage claimId="c" spaceId="s" />);
    const header = screen.getByRole('button', { name: 'Back to Explorer' }).closest('header') as HTMLElement;
    expect(header).toHaveClass('sticky', 'top-[var(--app-head-height,44px)]');
    expect(header).not.toHaveClass('top-0');
  });
});
