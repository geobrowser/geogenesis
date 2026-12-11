import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isChatOpenAtom } from '~/core/state/chat-store';
import { featureFlagsAtom } from '~/core/state/feature-flags';
import { clearLocalVotes, toggleLocalVote } from '~/core/state/local-votes';
import { closeSaveVotesPrompt, openSaveVotesPrompt } from '~/core/state/save-votes-prompt';

import { useMarkEmailCaptureShowing } from './email-capture-presence';
import { ExploreSaveToGeoPrompt, isChromiumDesktop } from './save-to-geo-prompt';
import { dismissedNoticesAtom, entitySidePanelAtom } from '~/atoms';

const store = getDefaultStore();

const mocks = vi.hoisted(() => ({ ready: true, authenticated: true, isModalOpen: false }));

vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: mocks.ready, authenticated: mocks.authenticated, isModalOpen: mocks.isModalOpen }),
}));

vi.mock('~/core/debates/matchmaking/use-debates-hub', () => ({
  useDebatesHub: () => ({ isOpen: false, open: vi.fn() }),
}));

vi.mock('~/design-system/client-only', () => ({
  ClientOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const INSTALL_URL = 'https://chromewebstore.google.com/detail/geo/abc';
const CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FIREFOX_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0';

const prompt = () => screen.queryByRole('complementary', { name: 'Save to Geo' });

/** The feed's debate cards, as stamped by `EntityFeed`; each sits `top` px from the viewport top. */
function stampDebates(tops: Record<number, number>) {
  for (const [ordinal, top] of Object.entries(tops)) {
    const element = document.createElement('article');
    element.setAttribute('data-explore-debate-ordinal', ordinal);
    element.getBoundingClientRect = () => ({ top }) as DOMRect;
    document.body.appendChild(element);
  }
}

function scrollTo(y: number) {
  act(() => {
    window.scrollY = y;
    window.dispatchEvent(new Event('scroll'));
  });
}

function setUserAgent(ua: string) {
  vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue(ua);
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GEO_LENS_INSTALL_URL', INSTALL_URL);
  // Synchronous frames. Returning 0 keeps the "frame pending" guard from latching.
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  setUserAgent(CHROME_UA);
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.innerHeight = 800;
  window.scrollY = 0;
  mocks.ready = true;
  mocks.authenticated = true;
  mocks.isModalOpen = false;
  store.set(featureFlagsAtom, { exploreRedesign: true });
  store.set(dismissedNoticesAtom, []);
  store.set(isChatOpenAtom, false);
  store.set(entitySidePanelAtom, null);
  closeSaveVotesPrompt();
  clearLocalVotes();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ExploreSaveToGeoPrompt', () => {
  it('comes up once the fourth debate reaches the bottom of the screen, and not before', () => {
    stampDebates({ 3: 300, 4: 1200 });
    render(<ExploreSaveToGeoPrompt />);

    scrollTo(400);
    expect(prompt()).toBeNull();

    document.querySelector('[data-explore-debate-ordinal="4"]')!.getBoundingClientRect = () =>
      ({ top: 790 }) as DOMRect;
    scrollTo(800);
    expect(prompt()).toBeInTheDocument();
    expect(screen.getByText('from anywhere across the web')).toBeInTheDocument();
  });

  it('uses the next drawn debate when the fourth is not drawn', () => {
    stampDebates({ 3: 100, 5: 500 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(600);
    expect(prompt()).toBeInTheDocument();
  });

  it('is up on mount for a restored scroll position', () => {
    stampDebates({ 4: 100 });
    window.scrollY = 3000;
    render(<ExploreSaveToGeoPrompt />);
    expect(prompt()).toBeInTheDocument();
  });

  it('stays up scrolling back a little, and goes at the very top', () => {
    stampDebates({ 4: 500 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);
    expect(prompt()).toBeInTheDocument();

    document.querySelector('[data-explore-debate-ordinal="4"]')!.getBoundingClientRect = () =>
      ({ top: 1100 }) as DOMRect;
    scrollTo(300);
    expect(prompt()).toBeInTheDocument();

    scrollTo(0);
    expect(prompt()).toBeNull();
  });

  it('links to the install page in a new tab, labeled for click analytics', () => {
    stampDebates({ 4: 100 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);

    const link = screen.getByRole('link', { name: 'Get the extension' });
    expect(link).toHaveAttribute('href', INSTALL_URL);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('data-geo-analytics-label', 'Get the extension');
  });

  it('stays closed for the rest of the session once dismissed', () => {
    stampDebates({ 4: 100 });
    const view = render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Geo Lens promotion' }));
    expect(prompt()).toBeNull();

    view.unmount();
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(1000);
    expect(prompt()).toBeNull();
  });

  it('renders nothing without an install URL', () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_LENS_INSTALL_URL', '');
    stampDebates({ 4: 100 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);
    expect(prompt()).toBeNull();
  });

  it('renders nothing with the redesign flag off', () => {
    store.set(featureFlagsAtom, {});
    stampDebates({ 4: 100 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);
    expect(prompt()).toBeNull();
  });

  it('renders nothing outside Chromium', () => {
    setUserAgent(FIREFOX_UA);
    stampDebates({ 4: 100 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);
    expect(prompt()).toBeNull();
  });

  it('never shows while the email card is up', () => {
    function EmailCard({ up }: { up: boolean }) {
      return up ? <Marker /> : null;
    }
    function Marker() {
      useMarkEmailCaptureShowing();
      return null;
    }
    stampDebates({ 4: 100 });
    const view = render(
      <>
        <EmailCard up />
        <ExploreSaveToGeoPrompt />
      </>
    );
    scrollTo(900);
    expect(prompt()).toBeNull();

    view.rerender(
      <>
        <EmailCard up={false} />
        <ExploreSaveToGeoPrompt />
      </>
    );
    expect(prompt()).toBeInTheDocument();
  });

  it('leaves a signed-out reader to the email card until they have closed it', () => {
    mocks.authenticated = false;
    stampDebates({ 4: 100 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);
    expect(prompt()).toBeNull();

    act(() => store.set(dismissedNoticesAtom, ['exploreEmailCapture']));
    expect(prompt()).toBeInTheDocument();
  });

  it('gives a signed-out voter the corner unless the save-votes sheet is asking', () => {
    mocks.authenticated = false;
    act(() => {
      toggleLocalVote({
        responseKind: 'stance',
        entityId: 'claim',
        spaceId: 'space',
        direction: 'positive',
        title: 'A claim',
      });
    });
    stampDebates({ 4: 100 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);
    expect(prompt()).toBeInTheDocument();

    act(() => openSaveVotesPrompt('threshold'));
    expect(prompt()).toBeNull();
  });

  it('steps aside while the chat panel or a side panel is open', () => {
    stampDebates({ 4: 100 });
    render(<ExploreSaveToGeoPrompt />);
    scrollTo(900);
    expect(prompt()).toBeInTheDocument();

    act(() => store.set(isChatOpenAtom, true));
    expect(prompt()).toBeNull();
    act(() => store.set(isChatOpenAtom, false));
    expect(prompt()).toBeInTheDocument();
  });
});

describe('isChromiumDesktop', () => {
  const nav = (fields: Record<string, unknown>) => fields as unknown as Navigator;

  it('reads the Chromium brand when the browser reports one', () => {
    expect(
      isChromiumDesktop(nav({ userAgent: '', userAgentData: { brands: [{ brand: 'Chromium' }], mobile: false } }))
    ).toBe(true);
    expect(
      isChromiumDesktop(nav({ userAgent: '', userAgentData: { brands: [{ brand: 'Chromium' }], mobile: true } }))
    ).toBe(false);
  });

  it('falls back to the user agent string', () => {
    expect(isChromiumDesktop(nav({ userAgent: CHROME_UA }))).toBe(true);
    expect(isChromiumDesktop(nav({ userAgent: FIREFOX_UA }))).toBe(false);
    expect(
      isChromiumDesktop(
        nav({
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
        })
      )
    ).toBe(false);
    expect(
      isChromiumDesktop(
        nav({
          userAgent:
            'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        })
      )
    ).toBe(false);
  });
});
