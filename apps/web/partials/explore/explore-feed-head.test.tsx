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
    // Desktop: the tab row scrolls away (not sticky); at md: and below it is one sticky 60px row.
    const header = container.querySelector('header')!;
    const headerClasses = header.className.split(' ');
    expect(headerClasses).toEqual(expect.arrayContaining(['h-[74px]', 'md:sticky', 'md:h-15']));
    expect(headerClasses).not.toContain('sticky');
    expect(headerClasses).not.toContain('md:pt-11');
    // Sort and filter are not in the head: a zero-height sticky anchor before it pins them.
    const anchor = container.querySelector('[data-explore-feed-options]')!;
    expect(anchor.className.split(' ')).toEqual(expect.arrayContaining(['sticky', 'h-0']));
    expect(anchor.nextElementSibling).toBe(header);
    expect(anchor.textContent).toBe('options');
    expect(header.textContent).not.toContain('options');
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
  it('declares what covers the feed without adding a box: the gutter on desktop, gutter + one 60px row at md', () => {
    expect(EXPLORE_HEAD_SCOPE_CLASS.split(' ')).toEqual([
      'contents',
      '[--app-head-height:var(--app-frame-top,0px)]',
      'md:[--app-head-height:calc(3.75rem+var(--app-frame-top,0px))]',
    ]);
  });
});
