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

  // `md:` rules come after `mobile:` ones in the stylesheet, so on a phone a plain `md:` utility silently
  // beats a `mobile:` one for the same property (it once pinned the phone row's right padding to 94px,
  // under the signed-in cluster, and dropped the icons 4px below the ☰).
  it('never sets one property under both mobile: and a plain md:, which md: would win on phones', () => {
    const { container } = render(<ExploreFeedHead tabs={<div>tabs</div>} options={<div>options</div>} />);
    const property = (utility: string) => utility.replace(/!$/, '').replace(/^-/, '').split('-')[0];
    for (const element of [container, ...Array.from(container.querySelectorAll('*'))]) {
      const classes = (element as Element).className?.toString().split(' ') ?? [];
      const phone = new Set(classes.filter(c => c.startsWith('mobile:')).map(c => property(c.slice(7))));
      const md = classes.filter(c => c.startsWith('md:') && !c.startsWith('md:min-')).map(c => property(c.slice(3)));
      expect(md.filter(p => phone.has(p))).toEqual([]);
    }
    // The sort and filter box centers in the 60px row at md: and below, whatever size the icons are.
    const options = container.querySelector('[data-explore-feed-options] > div')!;
    expect(options.className.split(' ')).toEqual(expect.arrayContaining(['md:top-0', 'md:h-15', 'md:items-center']));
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
