import '@testing-library/jest-dom/vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';

import type React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RETURN_MARKER_KEY } from '~/core/claims/page/claim-page-return';

import { ExploreClaimPageLink, type ExploreClaimPageTarget, claimPageStartSecond } from './explore-claim-page-link';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

// The real one reaches for the sync engine; what matters is that it forwards to a real anchor.
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({
    children,
    entityId: _entityId,
    spaceId: _spaceId,
    ...rest
  }: {
    children: React.ReactNode;
    entityId?: string;
    spaceId?: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...rest}>{children}</a>,
}));

const SPACE = '11111111111111111111111111111111';
const CLAIM = 'cccccccccccccccccccccccccccccccc';

function renderLink(target: Partial<ExploreClaimPageTarget> = {}) {
  render(
    <ExploreClaimPageLink
      claimPage={{ claimId: CLAIM, spaceId: SPACE, debateId: 'debate-1', sourceEntityId: 'debate-1', ...target }}
    >
      The claim
    </ExploreClaimPageLink>
  );
  return screen.getByRole('link', { name: 'The claim' });
}

function clickLink(anchor: HTMLElement, init?: MouseEventInit) {
  const event = createEvent.click(anchor, { button: 0, ...init });
  fireEvent(anchor, event);
  return event;
}

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/explore?tab=best');
  push.mockReset();
});

afterEach(cleanup);

describe('ExploreClaimPageLink', () => {
  it('renders the plain claim page as its href, leading with the debate', () => {
    expect(renderLink()).toHaveAttribute('href', `/space/${SPACE}/${CLAIM}?debate=debate-1`);
  });

  it('navigates an unmodified click itself, with the return nonce and the playing second', () => {
    const anchor = renderLink({ startSec: () => 42 });
    const event = clickLink(anchor);

    expect(event.defaultPrevented).toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
    const url = new URL(push.mock.calls[0][0], 'https://geo.test');
    expect(url.pathname).toBe(`/space/${SPACE}/${CLAIM}`);
    expect(url.searchParams.get('debate')).toBe('debate-1');
    expect(url.searchParams.get('t')).toBe('42');

    const marker = JSON.parse(window.sessionStorage.getItem(RETURN_MARKER_KEY) ?? 'null');
    expect(marker).toMatchObject({ source: 'explore', returnHref: '/explore?tab=best', entityId: 'debate-1' });
    expect(url.searchParams.get('rt')).toBe(marker.nonce);
  });

  it('carries no second when the card is not playing', () => {
    clickLink(renderLink({ startSec: () => null }));
    expect(new URL(push.mock.calls[0][0], 'https://geo.test').searchParams.has('t')).toBe(false);
  });

  it('leaves a modified click to the browser and writes no marker', () => {
    const startSec = vi.fn(() => 42);
    const anchor = renderLink({ startSec });
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }]) {
      const event = clickLink(anchor, init);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(push).not.toHaveBeenCalled();
    expect(startSec).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem(RETURN_MARKER_KEY)).toBeNull();
  });

  it('links a claim card to its page without a debate', () => {
    const anchor = renderLink({ debateId: null, sourceEntityId: CLAIM });
    expect(anchor).toHaveAttribute('href', `/space/${SPACE}/${CLAIM}`);
    clickLink(anchor);
    const url = new URL(push.mock.calls[0][0], 'https://geo.test');
    expect(url.searchParams.has('debate')).toBe(false);
    expect(url.searchParams.has('rt')).toBe(true);
  });
});

describe('claimPageStartSecond', () => {
  it('is the whole second while playing', () => {
    expect(claimPageStartSecond(true, 61_999)).toBe(61);
    expect(claimPageStartSecond(true, 0)).toBe(0);
  });

  it('is null when paused or without a position', () => {
    expect(claimPageStartSecond(false, 61_000)).toBeNull();
    expect(claimPageStartSecond(true, null)).toBeNull();
    expect(claimPageStartSecond(true, undefined)).toBeNull();
    expect(claimPageStartSecond(true, Number.NaN)).toBeNull();
  });
});
