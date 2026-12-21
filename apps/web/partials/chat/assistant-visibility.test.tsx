import { cleanup, render, screen } from '@testing-library/react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ChatLauncher } from './chat-launcher';
import { claimPageOwnsHeadAtom } from '~/atoms';

const nav = vi.hoisted(() => ({ pathname: '/' }));
const flags = vi.hoisted(() => ({ exploreRedesign: false }));

vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));
vi.mock('~/core/state/feature-flags', () => ({
  useFeatureFlag: (id: string) => (id === 'exploreRedesign' ? flags.exploreRedesign : false),
}));
vi.mock('next/dynamic', () => ({ default: () => () => <div data-testid="widget" /> }));

describe('the assistant on the graph explorer', () => {
  afterEach(cleanup);

  it.each(['/explore/graph/4ed3162278994f29bde7a6f7cf60e28e', '/explore/graph'])('is not offered on %s', pathname => {
    nav.pathname = pathname;
    render(<ChatLauncher />);
    expect(screen.queryByLabelText('Open assistant')).toBeNull();
  });

  it.each(['/explore', '/explore/graphs-of-the-week'])('is still offered on %s', pathname => {
    nav.pathname = pathname;
    render(<ChatLauncher />);
    expect(screen.getByLabelText('Open assistant')).toBeTruthy();
  });
});

describe('the assistant button on the Explore redesign (GEO-3999)', () => {
  afterEach(() => {
    cleanup();
    flags.exploreRedesign = false;
  });

  const launcher = (claimPage = false) => {
    const store = createStore();
    store.set(claimPageOwnsHeadAtom, claimPage);
    return render(
      <Provider store={store}>
        <ChatLauncher />
      </Provider>
    );
  };

  it('is hidden on Explore and on the claim page with the redesign on', () => {
    flags.exploreRedesign = true;
    nav.pathname = '/explore';
    launcher();
    expect(screen.queryByLabelText('Open assistant')).toBeNull();
    cleanup();
    nav.pathname = '/space/89bd89bf28ff8a0963faf92a8c905e20/695ff05556a34b479eda7cb11572ee99';
    launcher(true);
    expect(screen.queryByLabelText('Open assistant')).toBeNull();
  });

  it('stays on other pages with the redesign on', () => {
    flags.exploreRedesign = true;
    nav.pathname = '/space/89bd89bf28ff8a0963faf92a8c905e20';
    launcher();
    expect(screen.getByLabelText('Open assistant')).toBeTruthy();
  });

  it('stays on Explore and the claim page with the redesign off', () => {
    nav.pathname = '/explore';
    launcher();
    expect(screen.getByLabelText('Open assistant')).toBeTruthy();
    cleanup();
    nav.pathname = '/space/89bd89bf28ff8a0963faf92a8c905e20/695ff05556a34b479eda7cb11572ee99';
    launcher(true);
    expect(screen.getByLabelText('Open assistant')).toBeTruthy();
  });
});
