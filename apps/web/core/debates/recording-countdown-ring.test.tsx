import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { RecordingCountdownRing } from './recording-countdown-ring';
import { recordAnimationRestarts } from './turn-timer-fixtures';

const circumference = 2 * Math.PI * 21;

afterEach(cleanup);

describe('RecordingCountdownRing', () => {
  it('matches the processed-video geometry and typography', () => {
    render(<RecordingCountdownRing remainingSeconds={44} progress={1 / 45} variant="default" />);

    const timer = screen.getByLabelText('Phase timer: 44 seconds remaining');
    const svg = timer.querySelector('svg');
    const backdrop = timer.querySelector('[data-countdown-backdrop]');
    const track = timer.querySelector('[data-countdown-track]');
    const progress = timer.querySelector('[data-countdown-progress]');
    const number = screen.getByText('0:44');
    const stops = timer.querySelectorAll('stop');

    expect(timer).toHaveStyle({ width: '51px', height: '51px' });
    expect(timer).toHaveAttribute('data-muted-timer', 'false');
    expect(timer).toHaveAttribute('data-timer-progress', String(1 / 45));
    expect(svg).toHaveAttribute('viewBox', '0 0 51 51');
    expect(backdrop).toHaveAttribute('cx', '25.5');
    expect(backdrop).toHaveAttribute('cy', '25.5');
    expect(backdrop).toHaveAttribute('r', '25.5');
    expect(stops[0]).toHaveAttribute('stop-color', '#000000');
    expect(stops[0]).toHaveAttribute('stop-opacity', '0.5');
    expect(stops[1]).toHaveAttribute('stop-color', '#000000');
    expect(stops[1]).toHaveAttribute('stop-opacity', '0.25');
    expect(track).toHaveAttribute('cx', '25.5');
    expect(track).toHaveAttribute('cy', '25.5');
    expect(track).toHaveAttribute('r', '21');
    expect(track).toHaveAttribute('stroke', '#FFFFFF');
    expect(track).toHaveAttribute('stroke-opacity', '0.6');
    expect(track).toHaveAttribute('stroke-width', '3');
    expect(progress).toHaveAttribute('r', '21');
    expect(progress).toHaveAttribute('stroke', '#FFFFFF');
    expect(progress).toHaveAttribute('stroke-width', '3');
    expect(progress).toHaveAttribute('stroke-linecap', 'butt');
    expect(progress).toHaveAttribute('stroke-dasharray', String(circumference));
    expect(progress).toHaveAttribute('stroke-dashoffset', String(circumference / 45));
    expect(progress).toHaveAttribute('transform', 'rotate(-90 25.5 25.5)');
    expect(number).toHaveStyle({
      color: '#FFFFFF',
      fontFamily: 'var(--font-geist-medium)',
      fontSize: '15px',
      fontWeight: '500',
      lineHeight: '1',
      transform: 'none',
    });
  });

  // GEO-3911: turns run past a minute, so the ring reads as a clock rather than a second count.
  it('shows a turn longer than a minute as a clock', () => {
    const view = render(<RecordingCountdownRing remainingSeconds={120} progress={0} variant="default" />);
    expect(screen.getByText('2:00')).toBeInTheDocument();
    expect(screen.getByLabelText('Phase timer: 120 seconds remaining')).toBeInTheDocument();

    view.rerender(<RecordingCountdownRing remainingSeconds={100} progress={0.2} variant="default" openRounds />);
    expect(screen.getByText('1:40').style.fontSize).toBe('3cqw');
  });

  it('uses the exact warning color only for the warning variant', () => {
    const view = render(<RecordingCountdownRing remainingSeconds={5} progress={5 / 6} variant="warning" />);

    expect(view.container.querySelector('[data-countdown-progress]')).toHaveAttribute('stroke', '#FF4A26');
    expect(screen.getByText('0:05')).toHaveStyle({ color: '#FFFFFF' });

    view.rerender(<RecordingCountdownRing remainingSeconds={5} progress={5 / 6} variant="default" />);

    expect(view.container.querySelector('[data-countdown-progress]')).toHaveAttribute('stroke', '#FFFFFF');
  });

  it('keeps Open rounds shared-phase timers proportional without a speaking-turn build-up', () => {
    const view = render(<RecordingCountdownRing remainingSeconds={3} progress={0.7} variant="default" openRounds />);
    const timer = screen.getByLabelText('Phase timer: 3 seconds remaining');
    expect(timer.style.width).toBe('9cqw');
    expect(screen.getByText('0:03').style.fontSize).toBe('3cqw');
    expect(timer).not.toHaveAttribute('data-turn-timer');
    expect(timer).not.toHaveStyle({ scale: '1.3' });
    expect(timer.querySelector('[data-turn-timer-rim]')).toBeNull();
    expect(timer.querySelector('[data-turn-timer-track]')).toBeInTheDocument();

    // A format switch restores the fixed-format timer instead of retaining the room styling.
    view.rerender(<RecordingCountdownRing remainingSeconds={3} progress={0.7} variant="default" />);
    expect(timer).toHaveStyle({ width: '51px', height: '51px' });
    expect(timer.querySelector('[data-countdown-track]')).toBeInTheDocument();
  });

  it('preserves the subdued yielded-timer treatment', () => {
    render(<RecordingCountdownRing remainingSeconds={4} progress={2 / 3} variant="muted" />);

    const timer = screen.getByLabelText('Phase timer: 4 seconds remaining');
    expect(timer).toHaveAttribute('data-muted-timer', 'true');
    expect(timer.querySelector('[data-countdown-progress]')).toHaveAttribute('stroke', 'rgba(190,190,190,0.92)');
    expect(screen.getByText('0:04')).toHaveStyle({ color: 'var(--color-grey-02)' });
  });

  it('clamps progress to the valid ring range', () => {
    const view = render(<RecordingCountdownRing remainingSeconds={45} progress={-0.25} variant="default" />);

    expect(view.container.querySelector('[data-countdown-progress]')).toHaveAttribute('stroke-dashoffset', '0');

    view.rerender(<RecordingCountdownRing remainingSeconds={0} progress={1.25} variant="default" />);

    expect(view.container.querySelector('[data-countdown-progress]')).toHaveAttribute(
      'stroke-dashoffset',
      String(circumference)
    );
  });

  it('creates a unique backdrop gradient for every timer', () => {
    render(
      <>
        <RecordingCountdownRing remainingSeconds={20} progress={0} variant="default" />
        <RecordingCountdownRing remainingSeconds={20} progress={0} variant="default" />
      </>
    );

    const timers = screen.getAllByLabelText('Phase timer: 20 seconds remaining');
    const gradientIds = timers.map(timer => timer.querySelector('linearGradient')?.id);
    const fillReferences = timers.map(timer => timer.querySelector('[data-countdown-backdrop]')?.getAttribute('fill'));

    expect(new Set(gradientIds).size).toBe(2);
    expect(fillReferences).toEqual(gradientIds.map(id => `url(#${id})`));
  });

  describe('the Open rounds build-up (GEO-3315)', () => {
    const rim = (container: HTMLElement) => container.querySelector('[data-turn-timer-rim]');

    it('keeps the rim draining across a second, rather than remounting it each second', () => {
      const view = render(
        <RecordingCountdownRing
          remainingSeconds={4}
          progress={0.9}
          variant="warning"
          buildUp={{ remainingMs: 3_600 }}
        />
      );
      const before = rim(view.container);
      expect(before).toBeInTheDocument();

      view.rerender(
        <RecordingCountdownRing
          remainingSeconds={3}
          progress={0.92}
          variant="warning"
          buildUp={{ remainingMs: 3_100 }}
        />
      );
      // The same element, so its drain transitions on from where it was rather than snapping.
      expect(rim(view.container)).toBe(before);
      expect(before).toHaveStyle({ '--turn-timer-rim': `${(3_100 / 5_000) * 360}deg` });
    });

    it('restarts the pulse and glow each second without remounting them', () => {
      const { restarts, restore } = recordAnimationRestarts();
      try {
        const view = render(
          <RecordingCountdownRing
            remainingSeconds={4}
            progress={0.9}
            variant="warning"
            buildUp={{ remainingMs: 3_600 }}
          />
        );
        const face = view.container.querySelector('[data-recording-badge-face]') as HTMLElement;
        const warning = view.container.querySelector('[data-recording-warning-surface]') as HTMLElement;
        restarts.length = 0;

        view.rerender(
          <RecordingCountdownRing
            remainingSeconds={4}
            progress={0.91}
            variant="warning"
            buildUp={{ remainingMs: 3_400 }}
          />
        );
        // Not within a second: only a new second lands with a pulse.
        expect(restarts).toEqual([]);

        view.rerender(
          <RecordingCountdownRing
            remainingSeconds={3}
            progress={0.92}
            variant="warning"
            buildUp={{ remainingMs: 3_100 }}
          />
        );
        expect(restarts).toEqual(['none', 'none']);
        expect(face?.style.animation).toBe('');
        expect(view.container.querySelector('[data-recording-badge-face]')).toBe(face);
        expect(view.container.querySelector('[data-recording-warning-surface]')).toBe(warning);
      } finally {
        restore();
      }
    });
  });
});
