import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { KitPopover } from './popover';

vi.mock('./context', () => ({ usePage: () => ({ root: null }) }));

afterEach(cleanup);

const view = () =>
  render(
    <KitPopover className="g-hovercard" content={() => <a href="/space/s">In Space</a>}>
      <a href="/entity">Entity</a>
    </KitPopover>
  );
const anchor = () => screen.getByRole('link', { name: 'Entity' });

describe('KitPopover', () => {
  it('opens on focus, portaled, not as a tooltip, and closes on Escape', () => {
    view();
    fireEvent.focus(anchor());
    expect(screen.getByRole('link', { name: 'In Space' })).toBeTruthy();
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    expect(anchor().getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(anchor(), { key: 'Escape' });
    expect(screen.queryByRole('link', { name: 'In Space' })).toBeNull();
  });

  it('stays open while focus moves from the anchor into the card', () => {
    vi.useFakeTimers();
    try {
      view();
      fireEvent.focus(anchor());
      const inner = screen.getByRole('link', { name: 'In Space' });
      fireEvent.blur(anchor());
      fireEvent.focus(inner);
      act(() => void vi.advanceTimersByTime(500));
      expect(screen.getByRole('link', { name: 'In Space' })).toBeTruthy();
      fireEvent.blur(inner);
      act(() => void vi.advanceTimersByTime(500));
      expect(screen.queryByRole('link', { name: 'In Space' })).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a tap toggles the card instead of following the link', () => {
    view();
    fireEvent.pointerDown(anchor(), { pointerType: 'touch' });
    const tap = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => void anchor().dispatchEvent(tap));
    expect(tap.defaultPrevented).toBe(true);
    expect(screen.getByRole('link', { name: 'In Space' })).toBeTruthy();
    fireEvent.pointerDown(anchor(), { pointerType: 'touch' });
    fireEvent.click(anchor());
    expect(screen.queryByRole('link', { name: 'In Space' })).toBeNull();
  });

  it('a mouse click follows the link', () => {
    view();
    fireEvent.pointerDown(anchor(), { pointerType: 'mouse' });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => void anchor().dispatchEvent(click));
    expect(click.defaultPrevented).toBe(false);
  });
});
