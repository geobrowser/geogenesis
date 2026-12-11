import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { PersonalSpaceNavLink } from './browse-sidebar';

const mocks = vi.hoisted(() => ({
  pathname: '/explore',
  address: '0xabc' as string | null,
  pending: { isPending: false, topicId: null as string | null },
  viewed: vi.fn(),
}));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('~/core/wallet/account-readiness', () => ({ useAccountAddress: () => mocks.address }));
vi.mock('~/core/hooks/use-geo-profile', () => ({ useGeoProfile: () => ({ profile: null }) }));
vi.mock('~/core/state/pending-personal-space', () => ({ usePendingPersonalSpace: () => mocks.pending }));
vi.mock('~/core/analytics', () => ({ personalSpaceViewed: mocks.viewed }));
vi.mock('~/core/bounties/config', () => ({ useBountiesEnabled: () => false }));
vi.mock('~/core/hooks/use-space-id', () => ({ useSpaceId: () => null }));
vi.mock('~/partials/onboarding/onboarding-atoms', async () => {
  const { atom } = await import('jotai');
  return { avatarAtom: atom('') };
});
vi.mock('~/design-system/avatar', () => ({ Avatar: () => <span data-testid="avatar" /> }));
vi.mock('~/design-system/fallback-image', () => ({ FallbackImage: () => <img alt="" /> }));
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({ children, prefetch: _prefetch, ...props }: React.ComponentProps<'a'> & { prefetch?: boolean }) => (
    <a
      {...props}
      onClick={event => {
        event.preventDefault();
        props.onClick?.(event);
      }}
    >
      {children}
    </a>
  ),
}));

describe('PersonalSpaceNavLink', () => {
  beforeEach(() => {
    mocks.pathname = '/explore';
    mocks.address = '0xabc';
    mocks.pending = { isPending: false, topicId: null };
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('links to the personal space and logs the visit', async () => {
    render(<PersonalSpaceNavLink personalSpaceId="p1" />);
    const link = screen.getByRole('link', { name: 'Personal space' });
    expect(link).toHaveAttribute('href', '/space/p1');
    expect(link).not.toHaveClass('bg-divider');

    await userEvent.setup().click(link);
    expect(mocks.viewed).toHaveBeenCalledWith('p1', {
      navigation_source: 'browse_sidebar_primary',
      page_path: '/explore',
    });
  });

  it('logs the visit under the source it is given', async () => {
    render(<PersonalSpaceNavLink personalSpaceId="p1" navigationSource="left_nav_primary" />);
    await userEvent.setup().click(screen.getByRole('link', { name: 'Personal space' }));
    expect(mocks.viewed).toHaveBeenCalledWith('p1', { navigation_source: 'left_nav_primary', page_path: '/explore' });
  });

  it('marks the link active on the personal space page', () => {
    mocks.pathname = '/space/p1';
    render(<PersonalSpaceNavLink personalSpaceId="p1" />);
    expect(screen.getByRole('link', { name: 'Personal space' })).toHaveClass('bg-divider');
  });

  it('links to the pending page until the space id lands, without logging a visit', async () => {
    mocks.pending = { isPending: true, topicId: 't1' };
    render(<PersonalSpaceNavLink personalSpaceId={null} />);
    const link = screen.getByRole('link', { name: 'Personal space' });
    expect(link).toHaveAttribute('href', '/space/pending/t1');

    await userEvent.setup().click(link);
    expect(mocks.viewed).not.toHaveBeenCalled();
  });

  it('renders nothing with no space and nothing pending', () => {
    const { container } = render(<PersonalSpaceNavLink personalSpaceId={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
