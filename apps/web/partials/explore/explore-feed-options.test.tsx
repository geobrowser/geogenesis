import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ExplorePageSort } from '~/core/explore/explore-feed-params';
import type { ExploreFormat } from '~/core/explore/explore-format';
import type { ExploreTime } from '~/core/explore/fetch-explore-feed';

import { ExploreFeedOptions } from './explore-feed-options';

const handlers = { sort: vi.fn(), time: vi.fn(), format: vi.fn() };

function Harness({ sortOptions = ['for-you', 'best', 'new', 'top'] }: { sortOptions?: ExplorePageSort[] }) {
  const [sort, setSort] = React.useState<ExplorePageSort>('best');
  const [time, setTime] = React.useState<ExploreTime>('month');
  const [format, setFormat] = React.useState<ExploreFormat>('all');
  return (
    <>
      <ExploreFeedOptions
        sort={sort}
        sortOptions={sortOptions}
        time={time}
        format={format}
        onSortChange={value => {
          handlers.sort(value);
          setSort(value);
        }}
        onTimeChange={value => {
          handlers.time(value);
          setTime(value);
        }}
        onFormatChange={value => {
          handlers.format(value);
          setFormat(value);
        }}
      />
      <button type="button">outside</button>
    </>
  );
}

const flushFrame = () => act(() => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())));
const items = () => screen.getAllByRole('menuitemradio');
const names = () => items().map(item => item.textContent);

beforeEach(() => {
  for (const handler of Object.values(handlers)) handler.mockReset();
  // The real menu (Radix popover) measures itself; jsdom has no ResizeObserver.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ExploreFeedOptions', () => {
  it('offers For you, Best, New and Top, with Best checked and focused on open', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort debates' }));
    await flushFrame();
    expect(names()).toEqual(['For you', 'Best', 'New', 'Top']);
    const best = screen.getByRole('menuitemradio', { name: 'Best' });
    expect(best.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(best);
    // No range off Top.
    expect(screen.queryByRole('group', { name: 'Time range' })).toBeNull();
  });

  // jsdom does no layout, so this pins the rule: the list's height comes from the room Radix measures
  // under the trigger, not from a page head height that is wrong for a menu portaled to <body>.
  it('fits the list to the room under its trigger and scrolls inside it', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort debates' }));
    await flushFrame();
    const viewport = screen.getByRole('menuitemradio', { name: 'Best' }).closest('.overflow-y-auto')!;
    expect(viewport.className.split(' ')).toContain(
      'max-h-[min(480px,calc(var(--radix-popover-content-available-height,75vh)-2px))]'
    );
    expect(viewport.className).not.toContain('--app-head-height');
  });

  // The prototype's menus are a fixed 248px (`.feed-menu`), whatever their labels; without `!` the
  // menu shell's own `w-full` won and each menu shrank to its longest label.
  it('is the prototype’s fixed 248px wide, over the shell’s own width', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort debates' }));
    await flushFrame();
    const shell = screen.getByRole('menuitemradio', { name: 'Best' }).closest('.overflow-hidden')!;
    expect(shell.className.split(' ')).toContain('w-[min(248px,calc(100vw-74px))]!');
  });

  it('closes on a pick, and on Escape', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Sort debates' });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'New' }));
    expect(handlers.sort).toHaveBeenCalledWith('new');
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  // A press outside is Radix's popover dismissal, shared with every other Menu; Tab is this menu's own.
  it('closes when Tab leaves it', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Filter debates' }));
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('shows the range under Top only, staying open on Top so it can be picked', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort debates' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Top' }));
    const group = screen.getByRole('group', { name: 'Time range' });
    expect(group.textContent).toContain('Last month');
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'This week' }));
    expect(handlers.time).toHaveBeenCalledWith('week');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('offers the formats word for word', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Filter debates' }));
    expect(names()).toEqual(['All formats', 'Full debates', 'Clips', 'Claims', 'Topics']);
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Topics' }));
    expect(handlers.format).toHaveBeenCalledWith('topics');
  });

  it('opens on the first or last item from the trigger, and moves with the arrows, Home, End and letters', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Filter debates' });
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    await flushFrame();
    expect(document.activeElement?.textContent).toBe('Topics');
    const menu = screen.getByRole('menu');
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(document.activeElement?.textContent).toBe('All formats');
    fireEvent.keyDown(menu, { key: 'End' });
    expect(document.activeElement?.textContent).toBe('Topics');
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(document.activeElement?.textContent).toBe('All formats');
    fireEvent.keyDown(menu, { key: 'c' });
    expect(document.activeElement?.textContent).toBe('Clips');
    fireEvent.keyDown(menu, { key: 'c' });
    expect(document.activeElement?.textContent).toBe('Claims');
  });

  it('moves into an open menu from the trigger, and still opens on the checked item next time', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Sort debates' });
    fireEvent.click(trigger);
    await flushFrame();
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await flushFrame();
    expect(document.activeElement?.textContent).toBe('For you');
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(document.activeElement?.textContent).toBe('Top');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.click(trigger);
    if (screen.queryByRole('menu') === null) fireEvent.click(trigger);
    await flushFrame();
    expect(document.activeElement?.textContent).toBe('Best');
  });
});
