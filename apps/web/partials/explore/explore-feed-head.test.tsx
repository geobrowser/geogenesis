import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { LeftNavDrawerContext } from '~/partials/left-nav/left-nav-drawer-context';

import { EXPLORE_HEAD_SCOPE_CLASS, ExploreFeedHead } from './explore-feed-head';

afterEach(cleanup);

describe('ExploreFeedHead', () => {
  it('is as tall as the declared head height, and its ☰ opens the drawer and is what focus returns to', () => {
    const setOpen = vi.fn();
    const triggerRef = React.createRef<HTMLButtonElement>();
    const { container } = render(
      <LeftNavDrawerContext.Provider value={{ open: false, setOpen, triggerRef }}>
        <ExploreFeedHead tabs={<div>tabs</div>} options={<div>options</div>} />
      </LeftNavDrawerContext.Provider>
    );
    // Its height is the variable its scope declares, so the head and the cards' margin can't disagree.
    expect(container.querySelector('header')?.className.split(' ')).toEqual(
      expect.arrayContaining(['sticky', 'h-[var(--app-head-height)]'])
    );
    expect(container.querySelector('header')?.className).not.toMatch(/(^|\s)(md:)?h-(auto|\[\d)/);
    expect(screen.getByRole('heading', { name: 'Explorer' })).toBeTruthy();
    const menu = screen.getByRole('button', { name: 'Open browse menu' });
    expect(triggerRef.current).toBe(menu);
    fireEvent.click(menu);
    expect(setOpen).toHaveBeenCalledWith(true);
  });

  it('has no ☰ outside the redesign chrome', () => {
    render(<ExploreFeedHead tabs={null} options={null} />);
    expect(screen.queryByRole('button', { name: 'Open browse menu' })).toBeNull();
  });
});

describe('EXPLORE_HEAD_SCOPE_CLASS', () => {
  // jsdom does no layout, so this pins the declaration; the head's box is checked against it in a browser.
  it('declares the head height without adding a box: 74px, and two rem rows (44 + 44 + 6) at md', () => {
    expect(EXPLORE_HEAD_SCOPE_CLASS.split(' ')).toEqual([
      'contents',
      '[--app-head-height:74px]',
      'md:[--app-head-height:5.875rem]',
    ]);
  });
});
