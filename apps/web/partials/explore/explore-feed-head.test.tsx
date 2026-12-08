import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { LeftNavDrawerContext } from '~/partials/left-nav/left-nav-drawer-context';

import { ExploreFeedHead } from './explore-feed-head';

afterEach(cleanup);

describe('ExploreFeedHead', () => {
  it('is the page head, and its ☰ opens the drawer and is what focus returns to', () => {
    const setOpen = vi.fn();
    const triggerRef = React.createRef<HTMLButtonElement>();
    const { container } = render(
      <LeftNavDrawerContext.Provider value={{ open: false, setOpen, triggerRef }}>
        <ExploreFeedHead tabs={<div>tabs</div>} options={<div>options</div>} />
      </LeftNavDrawerContext.Provider>
    );
    // `data-explore-feed-head` is what styles.css keys the page's scroll padding on.
    expect(container.querySelector('header[data-app-head][data-explore-feed-head]')).toBeTruthy();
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
