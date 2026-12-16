import '@testing-library/jest-dom/vitest';
import { cleanup, render } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import {
  APP_FRAME_COLUMN_CLASS,
  APP_FRAME_COLUMN_PENDING_CLASS,
  APP_SHELL_GUTTER_PENDING_CLASS,
  AppFrameMat,
  CLAIM_PAGE_PENDING_COLUMN_CLASS,
  LEFT_NAV_SLOT_PENDING_CLASS,
  PAGE_OWNS_HEAD_NAVBAR_PENDING_CLASS,
  appShellGutterClass,
  isFramedPath,
} from './app-frame';
import { EXPLORE_REDESIGN_ATTRIBUTE } from './app-frame-prepaint';
import { LEFT_NAV_WIDTH_PX } from './left-nav';

afterEach(cleanup);

describe('isFramedPath', () => {
  it('frames Explore only', () => {
    expect(isFramedPath('/explore')).toBe(true);
    for (const path of ['/explore/x', '/bounties', '/space/abc', '/', null, undefined]) {
      expect(isFramedPath(path)).toBe(false);
    }
  });
});

describe('APP_FRAME_COLUMN_CLASS', () => {
  it('insets the column by the prototype’s gutters and publishes the top one', () => {
    expect(APP_FRAME_COLUMN_CLASS.split(' ')).toEqual(
      expect.arrayContaining(['mt-4', 'mr-4', '[--app-frame-top:16px]', 'mobile:mt-1', 'mobile:[--app-frame-top:4px]'])
    );
  });
});

describe('appShellGutterClass', () => {
  it('drops the shell’s 2ch gutter on a page that draws its own head, so Explore’s column spans the frame', () => {
    expect(appShellGutterClass({ graphExplorerActive: false, pageOwnsHead: false })).toBe('2xl:px-[2ch]');
    expect(appShellGutterClass({ graphExplorerActive: false, pageOwnsHead: true })).toBeUndefined();
    expect(appShellGutterClass({ graphExplorerActive: true, pageOwnsHead: false })).toBeUndefined();
  });
});

describe('before hydration', () => {
  const mark = `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&]:`;

  it('draws the same frame as APP_FRAME_COLUMN_CLASS, under the head script’s mark only', () => {
    const expected = APP_FRAME_COLUMN_CLASS.split(' ').map(token =>
      token.startsWith('mobile:') ? `mobile:${mark}${token.slice('mobile:'.length)}` : `${mark}${token}`
    );
    expect(APP_FRAME_COLUMN_PENDING_CLASS.split(' ')).toEqual(expected);
  });

  it('holds the open nav’s width in the nav slot and hides the old sidebar', () => {
    expect(LEFT_NAV_SLOT_PENDING_CLASS.split(' ')).toEqual([
      `${mark}w-[${LEFT_NAV_WIDTH_PX}px]`,
      `${mark}shrink-0`,
      `${mark}bg-[#f9f9f9]`,
      `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&>*]:hidden`,
    ]);
  });

  it('hides the navbar and drops the 2ch gutter under the mark only, as Explore’s own head does after hydration', () => {
    expect(PAGE_OWNS_HEAD_NAVBAR_PENDING_CLASS.split(' ')).toEqual([
      `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&_[data-app-navbar]]:hidden`,
    ]);
    expect(APP_SHELL_GUTTER_PENDING_CLASS.split(' ')).toEqual([`2xl:${mark}px-0`]);
  });

  it('shows a pending mat only under the mark', () => {
    const { container, rerender } = render(<AppFrameMat navWidth={220} pending />);
    const mat = container.querySelector<HTMLElement>('[data-app-frame]')!;
    expect(mat).toHaveClass('hidden', `${mark}block`);

    rerender(<AppFrameMat navWidth={220} />);
    expect(mat).not.toHaveClass('hidden');
  });

  describe('on a claim route (GEO-3974)', () => {
    const claimMark = `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&:has([data-claim-page-pending])]:`;

    it('hides the navbar and today’s page, unpads the page and draws the same frame, under both marks only', () => {
      const frame = APP_FRAME_COLUMN_CLASS.split(' ').map(token =>
        token.startsWith('mobile:') ? `mobile:${claimMark}${token.slice('mobile:'.length)}` : `${claimMark}${token}`
      );
      expect(CLAIM_PAGE_PENDING_COLUMN_CLASS.split(' ')).toEqual([
        `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&:has([data-claim-page-pending])_[data-app-navbar]]:hidden`,
        `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&:has([data-claim-page-pending])_main>*]:invisible`,
        `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&:has([data-claim-page-pending])_:has(>main)]:px-0`,
        `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&:has([data-claim-page-pending])_main]:mx-0`,
        `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&:has([data-claim-page-pending])_main]:max-w-none`,
        `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]_&:has([data-claim-page-pending])_main]:py-0`,
        ...frame,
      ]);
    });

    it('shows its pending mat only while the claim route is marked', () => {
      const { container } = render(<AppFrameMat navWidth={220} pending="claim-page" />);
      const mat = container.querySelector<HTMLElement>('[data-app-frame]')!;
      expect(mat).toHaveClass('hidden', `[html[${EXPLORE_REDESIGN_ATTRIBUTE}]:has([data-claim-page-pending])_&]:block`);
      expect(mat).not.toHaveClass(`${mark}block`);
    });
  });
});

describe('AppFrameMat', () => {
  it('starts at the nav’s edge, never takes pointer events, and draws the rounded border', () => {
    const { container, rerender } = render(<AppFrameMat navWidth={220} />);
    const mat = container.querySelector<HTMLElement>('[data-app-frame]')!;
    expect(mat).toHaveAttribute('aria-hidden');
    expect(mat).toHaveClass('pointer-events-none', 'fixed', 'z-[62]');
    expect(mat.style.left).toBe('220px');
    const edge = mat.firstElementChild!;
    expect(edge).toHaveClass('rounded-t-[20px]', 'border-[#ececec]', 'top-4', 'right-4');

    rerender(<AppFrameMat navWidth={64} />);
    expect(mat.style.left).toBe('64px');
  });
});
