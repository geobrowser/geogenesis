import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { browseSidebarShownAtom } from '~/core/state/browse-sidebar-state';

import { AccountCluster } from './account-cluster';

const mocks = vi.hoisted(() => ({ authenticated: false, mounts: 0 }));

vi.mock('~/core/wallet/auth-hooks', () => ({ usePrivy: () => ({ authenticated: mocks.authenticated }) }));
vi.mock('~/design-system/client-only', () => ({
  ClientOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
// Both dynamic pieces: Create is a plain button, and the account actions count their mounts.
vi.mock('next/dynamic', () => ({
  default: (load: () => Promise<unknown>) =>
    String(load).includes('create-entity')
      ? () => <button type="button">Create</button>
      : function AccountActions() {
          React.useEffect(() => {
            mocks.mounts += 1;
          }, []);
          return <div data-testid="account-actions" />;
        },
}));
vi.mock('./left-nav', () => ({
  ACCOUNT_CLUSTER_HEIGHT_VAR: '--account-cluster-height',
  ACCOUNT_CLUSTER_WIDTH_VAR: '--account-cluster-width',
  LEFT_NAV_WIDTH_PX: 220,
  LEFT_NAV_RAIL_WIDTH_PX: 64,
  LeftNavLoginPill: ({ className }: { className?: string }) => (
    <button type="button" className={className}>
      Login or Sign up
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  mocks.authenticated = false;
  mocks.mounts = 0;
});

function renderCluster(store = createStore(), hidden = false) {
  const utils = render(
    <Provider store={store}>
      <AccountCluster hidden={hidden} />
    </Provider>
  );
  const rerender = (nextHidden: boolean) =>
    utils.rerender(
      <Provider store={store}>
        <AccountCluster hidden={nextHidden} />
      </Provider>
    );
  return { ...utils, rerender, store };
}

describe('AccountCluster', () => {
  it('signed out: the pill on desktop; nothing in the phone head (sign-in is in the drawer), still mounted', () => {
    const { container } = renderCluster();

    expect(screen.getByRole('button', { name: 'Login or Sign up' })).toHaveClass('mobile:hidden');
    const actions = screen.getByTestId('account-actions');
    expect(actions.parentElement).toHaveClass('hidden');
    expect(actions.parentElement).not.toHaveClass('mobile:flex');
    expect(container.querySelector('[data-account-cluster]')).toHaveClass('mobile:hidden');
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument();
  });

  it('signed in: stays in the phone head', () => {
    mocks.authenticated = true;
    const { container } = renderCluster();
    expect(container.querySelector('[data-account-cluster]')).not.toHaveClass('mobile:hidden');
  });

  it('signed in: Create (desktop only) and the account controls, no pill', () => {
    mocks.authenticated = true;
    renderCluster();

    expect(screen.queryByRole('button', { name: 'Login or Sign up' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create' }).parentElement).toHaveClass('mobile:hidden');
    expect(screen.getByTestId('account-actions').parentElement).not.toHaveClass('hidden');
  });

  // A profile save or an open menu lives in the account actions. Fullscreen, the rail and the
  // breakpoint only restyle the cluster; none of them may remount what is inside it.
  it('sits level with the navbar on a phone, below a framed page’s top gutter', () => {
    const { container } = renderCluster();
    const cluster = container.querySelector('[data-account-cluster]');
    // The navbar sticks at `--app-frame-top` (4px on Explore's phone panel); at top-0 the cluster's
    // controls sat 4px above the ☰ beside them.
    expect(cluster).toHaveClass('mobile:top-[var(--app-frame-top,0px)]');
    expect(cluster).not.toHaveClass('mobile:top-0');
  });

  it('hides with CSS in fullscreen and never remounts the account controls', () => {
    mocks.authenticated = true;
    const { rerender, store, container } = renderCluster();
    const cluster = container.querySelector('[data-account-cluster]');
    const actions = screen.getByTestId('account-actions');

    rerender(true);
    expect(cluster).toHaveClass('hidden');
    expect(screen.getByTestId('account-actions')).toBe(actions);

    React.act(() => store.set(browseSidebarShownAtom, false));
    rerender(false);
    expect(cluster).not.toHaveClass('hidden');
    expect(cluster).toHaveStyle({ width: '64px' });
    expect(screen.getByTestId('account-actions')).toBe(actions);
    expect(mocks.mounts).toBe(1);
  });

  // Round 8 item 5: a page that draws its own phone head (the claim page) hid the whole cluster, so
  // desktop lost "Login or Sign up" at the nav's foot. Phones only.
  it('keeps the desktop pill when hidden on phones only', () => {
    const { container } = render(
      <Provider store={createStore()}>
        <AccountCluster hiddenOnPhones />
      </Provider>
    );
    const cluster = container.querySelector('[data-account-cluster]');
    expect(cluster).toHaveClass('mobile:hidden');
    expect(cluster).not.toHaveClass('hidden');
    expect(screen.getByRole('button', { name: 'Login or Sign up' })).toBeInTheDocument();
  });

  it('takes AppChrome’s framed call for its divider, off the framed paths too', () => {
    const { container } = render(
      <Provider store={createStore()}>
        <AccountCluster framed />
      </Provider>
    );
    expect(container.querySelector('[data-account-cluster]')).toHaveClass('border-transparent');
  });
});
