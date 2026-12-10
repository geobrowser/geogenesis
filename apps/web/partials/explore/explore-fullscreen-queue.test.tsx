import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FULLSCREEN_QUEUE_PARAM, readFullscreenQueue } from '~/core/debates/browse/fullscreen-queue';

import {
  ExploreFullscreenQueueProvider,
  type ExploreFullscreenQueueSnapshot,
  useExploreFullscreenOpen,
} from './explore-fullscreen-queue';

const mocks = vi.hoisted(() => ({ routerPush: vi.fn() }));

vi.mock('next/navigation', async () => {
  const actual = await vi.importActual<typeof import('next/navigation')>('next/navigation');
  return { ...actual, useRouter: () => ({ push: mocks.routerPush, prefetch: vi.fn() }) };
});

const HREF = '/space/s1/lead1';

function FullscreenLink() {
  const onClick = useExploreFullscreenOpen(HREF, 'lead1', 's1');
  return (
    <a href={HREF} onClick={onClick}>
      Full screen
    </a>
  );
}

const claimSnapshot = (): ExploreFullscreenQueueSnapshot => ({
  entries: [
    { debateId: 'lead1', spaceId: 's1' },
    { debateId: 'next2', spaceId: 's1' },
  ],
  feed: null,
  returnHref: '/space/s1/claim1?debate=lead1',
});

function pushedQueue() {
  const pushed = mocks.routerPush.mock.calls[0]?.[0] as string;
  return readFullscreenQueue(new URL(pushed, 'https://geo.test').searchParams.get(FULLSCREEN_QUEUE_PARAM));
}

afterEach(cleanup);

beforeEach(() => {
  window.sessionStorage.clear();
  mocks.routerPush.mockReset();
});

describe('ExploreFullscreenQueueProvider', () => {
  it("records a claim page's own debates under its source, and opens full screen on them", () => {
    render(
      <ExploreFullscreenQueueProvider enabled source="claim" snapshot={claimSnapshot}>
        <FullscreenLink />
      </ExploreFullscreenQueueProvider>
    );
    const click = fireEvent.click(screen.getByText('Full screen'));
    expect(click).toBe(false);
    expect(mocks.routerPush).toHaveBeenCalledTimes(1);
    expect(mocks.routerPush.mock.calls[0]?.[0]).toMatch(new RegExp(`^${HREF}\\?${FULLSCREEN_QUEUE_PARAM}=`));
    expect(pushedQueue()).toMatchObject({
      source: 'claim',
      feed: null,
      returnHref: '/space/s1/claim1?debate=lead1',
      entries: claimSnapshot().entries,
    });
  });

  it("records Explore's source when none is named", () => {
    render(
      <ExploreFullscreenQueueProvider enabled snapshot={claimSnapshot}>
        <FullscreenLink />
      </ExploreFullscreenQueueProvider>
    );
    fireEvent.click(screen.getByText('Full screen'));
    expect(pushedQueue()?.source).toBe('explore');
  });

  it('leaves the plain link when not enabled', () => {
    render(
      <ExploreFullscreenQueueProvider enabled={false} source="claim" snapshot={claimSnapshot}>
        <FullscreenLink />
      </ExploreFullscreenQueueProvider>
    );
    // jsdom does not navigate; the click is simply not taken.
    expect(fireEvent.click(screen.getByText('Full screen'))).toBe(true);
    expect(mocks.routerPush).not.toHaveBeenCalled();
  });
});
