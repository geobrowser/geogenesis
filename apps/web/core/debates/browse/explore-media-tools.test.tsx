import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { EXPLORE_TRANSPORT_IDLE_MS, EXPLORE_UNDER_TRANSPORT_CLASS, ExploreTransport } from './explore-media-tools';

function renderTransport(paused: boolean) {
  const handlers = { onRewind: vi.fn(), onTogglePause: vi.fn(), onForward: vi.fn() };
  const view = render(
    <div data-testid="stage" className="group/stage relative">
      <ExploreTransport paused={paused} {...handlers} />
    </div>
  );
  const transport = () => view.container.querySelector<HTMLElement>('[data-explore-transport]')!;
  const shown = () => transport().hasAttribute('data-explore-transport-shown');
  return { ...view, handlers, transport, shown };
}

/**
 * jsdom has no PointerEvent, so `pointerType` is set on a plain event of the pointer's type. React
 * draws its pointer enter and leave from `pointerover` and `pointerout`.
 */
function pointer(target: Element, type: string, pointerType: string) {
  const event = new Event(type, { bubbles: type !== 'pointerleave' });
  Object.defineProperty(event, 'pointerType', { value: pointerType });
  fireEvent(target, event);
}

describe('ExploreTransport', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('is centered on the whole media box, not on one tile (Preston’s round 8)', () => {
    const { transport } = renderTransport(true);
    expect(transport()).toHaveClass('top-1/2', 'left-1/2', '-translate-x-1/2', '-translate-y-1/2');
    expect(transport()).not.toHaveClass('top-1/4');
  });

  it('is up while paused and out of the way while playing', () => {
    const paused = renderTransport(true);
    expect(paused.shown()).toBe(true);
    expect(paused.transport()).toHaveClass('opacity-100');
    paused.unmount();

    const playing = renderTransport(false);
    expect(playing.shown()).toBe(false);
    expect(playing.transport()).toHaveClass('opacity-0', 'pointer-events-none');
  });

  it('comes up for three seconds when a mouse moves over the playing picture, then goes', () => {
    vi.useFakeTimers();
    const { shown } = renderTransport(false);
    const stage = screen.getByTestId('stage');

    pointer(stage, 'pointermove', 'mouse');
    expect(shown()).toBe(true);
    act(() => {
      vi.advanceTimersByTime(EXPLORE_TRANSPORT_IDLE_MS - 1);
    });
    expect(shown()).toBe(true);
    // Moving again restarts the three seconds.
    pointer(stage, 'pointermove', 'mouse');
    act(() => {
      vi.advanceTimersByTime(EXPLORE_TRANSPORT_IDLE_MS - 1);
    });
    expect(shown()).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(shown()).toBe(false);

    // Leaving the picture puts it away at once.
    pointer(stage, 'pointermove', 'mouse');
    expect(shown()).toBe(true);
    pointer(stage, 'pointerleave', 'mouse');
    expect(shown()).toBe(false);
  });

  it('stays up while the pointer rests on it or a control in it has focus', () => {
    vi.useFakeTimers();
    const { shown, transport } = renderTransport(false);
    pointer(screen.getByTestId('stage'), 'pointermove', 'mouse');
    pointer(transport(), 'pointerover', 'mouse');
    act(() => {
      vi.advanceTimersByTime(EXPLORE_TRANSPORT_IDLE_MS * 2);
    });
    expect(shown()).toBe(true);
    pointer(transport(), 'pointerout', 'mouse');
    expect(shown()).toBe(false);

    act(() => {
      screen.getByRole('button', { name: 'Pause video' }).focus();
    });
    expect(shown()).toBe(true);
    act(() => {
      screen.getByRole('button', { name: 'Pause video' }).blur();
    });
    expect(shown()).toBe(false);
  });

  it('does not stay up over a playing card after a tap on its play focuses the button', () => {
    const handlers = { onRewind: vi.fn(), onTogglePause: vi.fn(), onForward: vi.fn() };
    const view = render(
      <div data-testid="stage" className="group/stage relative">
        <ExploreTransport paused {...handlers} />
      </div>
    );
    const transport = () => view.container.querySelector<HTMLElement>('[data-explore-transport]')!;
    const play = screen.getByRole('button', { name: 'Play video' });
    // A tap, as Chrome on Android sends it: the pointer is gone before the button takes focus.
    pointer(play, 'pointerover', 'touch');
    pointer(play, 'pointerdown', 'touch');
    pointer(play, 'pointerup', 'touch');
    pointer(play, 'pointerout', 'touch');
    act(() => play.focus());
    fireEvent.click(play);
    view.rerender(
      <div data-testid="stage" className="group/stage relative">
        <ExploreTransport paused={false} {...handlers} />
      </div>
    );
    expect(transport()).not.toHaveAttribute('data-explore-transport-shown');
    expect(transport()).toHaveClass('opacity-0', 'pointer-events-none');

    // Focus from the keyboard afterwards still holds it up.
    act(() => play.blur());
    act(() => screen.getByRole('button', { name: 'Pause video' }).focus());
    expect(transport()).toHaveAttribute('data-explore-transport-shown');
  });

  it('does not come up for a touch moving over the playing picture', () => {
    const { shown } = renderTransport(false);
    pointer(screen.getByTestId('stage'), 'pointermove', 'touch');
    expect(shown()).toBe(false);
  });

  it('marks what sits in the middle of the media to stand down while it is up', () => {
    expect(EXPLORE_UNDER_TRANSPORT_CLASS.split(' ')).toContain(
      'group-has-[[data-explore-transport-shown]]/stage:invisible'
    );
  });

  // Preston's round 8: a `?debate=` lead's caption read through its paused play ("There are people
  // th▶t cannot leave their"). Every centered play control stands the caption down while it shows.
  it('stands the middle down under every centered play control, not just the transport', () => {
    expect(EXPLORE_UNDER_TRANSPORT_CLASS.split(' ')).toEqual(
      expect.arrayContaining([
        // Replay and other centered controls that show whenever they are rendered.
        'group-has-[[data-explore-centered-play]]/stage:invisible',
        // The poster Play shows on hover or keyboard focus, and so does the caption's standing down.
        'group-hover/stage:group-has-[[data-explore-poster-play]]/stage:invisible',
        'group-has-[[data-explore-poster-play]:focus-visible]/stage:invisible',
      ])
    );
  });
});
