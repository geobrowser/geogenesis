import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { type PeerSchedule, type PeerSlot, formatViewerInstant } from '~/core/availability/peer-schedule';

import {
  MUTUAL_SLOT,
  PEER_ONLY_SLOT,
  type PeerAvailabilityBooking,
  PeerAvailabilityView,
  SELECTED_SLOT,
  requestSentMessage,
} from './peer-availability';

// A fixed clock, so the seven columns and their labels are the same on every run. A Monday, early
// enough that the fixtures' slots on it are still ahead: the view drops ones that have gone.
const NOW = new Date('2026-09-21T08:00:00Z');

/** Chips are labelled in the viewer's zone; UTC on both sides keeps the fixtures readable. */
const slot = (hour: number, viewerIsFree = true, day = 21): PeerSlot => ({
  start: `2026-09-${day}T${String(hour).padStart(2, '0')}:00:00Z`,
  end: `2026-09-${day}T${String(hour).padStart(2, '0')}:30:00Z`,
  viewerIsFree,
});

const schedule = (overrides: Partial<PeerSchedule> = {}): PeerSchedule => ({
  userId: 'user-peer',
  viewerTimezone: 'UTC',
  peerTimezone: 'UTC',
  viewerHasSchedule: true,
  peerHasSchedule: true,
  theirWeekKnown: true,
  slots: [slot(13)],
  ...overrides,
});

const setup = (overrides: Partial<PeerSchedule> = {}, peerName: string | null = 'Ada') => ({
  user: userEvent.setup(),
  ...render(<PeerAvailabilityView schedule={schedule(overrides)} peerName={peerName} now={NOW} />),
});

const booking = (overrides: Partial<PeerAvailabilityBooking> = {}): PeerAvailabilityBooking => ({
  onRequest: vi.fn(),
  pending: false,
  error: null,
  ...overrides,
});

const setupBooking = (book: PeerAvailabilityBooking, overrides: Partial<PeerSchedule> = {}) => ({
  user: userEvent.setup(),
  ...render(<PeerAvailabilityView schedule={schedule(overrides)} peerName="Ada" now={NOW} booking={book} />),
});

const day = (date: string) => screen.getByTestId(`peer-day-${date}`);

afterEach(cleanup);

describe('PeerAvailabilityView', () => {
  it('names both people and both zones', () => {
    setup({ viewerTimezone: 'America/New_York', peerTimezone: 'Europe/Berlin' });

    expect(screen.getByRole('heading', { name: 'When Ada is free' })).toBeInTheDocument();
    expect(screen.getByText(/America\/New_York/)).toBeInTheDocument();
    expect(screen.getByText(/Europe\/Berlin/)).toBeInTheDocument();
  });

  // geo-chat leaves a zone empty when that side has no saved schedule, which is exactly the case
  // this view has to draw -- naming it unconditionally rendered "Ada is in ,".
  it('drops the zone line rather than naming an empty zone', () => {
    setup({ peerTimezone: '', peerHasSchedule: false, slots: [] });

    expect(screen.getByText('Times shown in your local time.')).toBeInTheDocument();
    expect(screen.queryByText(/is in ,/)).not.toBeInTheDocument();
  });

  it('falls back to the neutral label, never the id, when nobody supplied a name', () => {
    setup({}, null);
    expect(screen.getByRole('heading', { name: /Debater/ })).toBeInTheDocument();
    expect(screen.queryByText(/user-pee/)).not.toBeInTheDocument();
  });

  it('shows the unknown-week state on a deployment that cannot send it', () => {
    setup({ theirWeekKnown: false, slots: [] });
    expect(screen.getByText(/Can’t show Ada’s week from this server yet/)).toBeInTheDocument();
  });

  it('draws seven days', () => {
    setup();
    expect(screen.getAllByTestId(/^peer-day-/)).toHaveLength(7);
    expect(within(day('2026-09-21')).getByText('Today')).toBeInTheDocument();
    expect(within(day('2026-09-22')).getByText('Tue')).toBeInTheDocument();
  });

  describe('solid and dashed', () => {
    it('draws a mutual slot solid', () => {
      setup({ slots: [slot(13, true)] });
      expect(within(day('2026-09-21')).getByRole('button', { name: /1pm/ })).toHaveAttribute('data-viewer-free');
    });

    it('draws a slot only they are free for dashed, and still pickable', async () => {
      const { user } = setup({ slots: [slot(13, false)] });
      const chip = within(day('2026-09-21')).getByRole('button', { name: /1pm/ });

      expect(chip).not.toHaveAttribute('data-viewer-free');
      expect(chip.className).toContain('border-dashed');

      // Selection exists although nothing consumes it yet -- the scheduling slice hangs off this.
      await user.click(chip);
      expect(chip).toHaveAttribute('aria-pressed', 'true');
    });

    it('shows a viewer with no schedule the whole week, dashed, rather than nothing', () => {
      setup({
        viewerHasSchedule: false,
        slots: [slot(13, false), slot(14, false)],
      });

      const chips = within(day('2026-09-21')).getAllByRole('button');
      expect(chips).toHaveLength(2);
      expect(chips.every(chip => !chip.hasAttribute('data-viewer-free'))).toBe(true);
    });
  });

  // Against the shared constants rather than literal colors, so a palette change keeps these green
  // and a chip drifting from its legend swatch does not.
  describe('slot looks', () => {
    const wears = (element: Element, look: string) => look.split(' ').every(name => element.classList.contains(name));
    const swatch = (label: string) =>
      within(screen.getByRole('list', { name: 'Legend' }))
        .getByText(label)
        .closest('li')!
        .querySelector('[aria-hidden]')!;

    it('draws each chip in the look its legend swatch shows', () => {
      setup({ slots: [slot(13, true), slot(14, false)] });
      const monday = within(day('2026-09-21'));
      const mutual = monday.getByRole('button', { name: /1pm/ });
      const theirs = monday.getByRole('button', { name: /2pm/ });

      expect(wears(mutual, MUTUAL_SLOT) && wears(swatch('You’re both free'), MUTUAL_SLOT)).toBe(true);
      expect(wears(theirs, PEER_ONLY_SLOT) && wears(swatch('Ada is free'), PEER_ONLY_SLOT)).toBe(true);
      expect(wears(mutual, PEER_ONLY_SLOT) || wears(theirs, MUTUAL_SLOT)).toBe(false);
    });

    // Stacked rather than swapped, the unselected fill and border would fight the selected ones.
    it('replaces a picked chip’s look rather than layering over it', async () => {
      const { user } = setup({ slots: [slot(13, true), slot(14, false)] });
      const monday = within(day('2026-09-21'));

      for (const [name, look] of [
        [/1pm/, MUTUAL_SLOT],
        [/2pm/, PEER_ONLY_SLOT],
      ] as const) {
        const chip = monday.getByRole('button', { name });
        await user.click(chip);
        expect(wears(chip, SELECTED_SLOT)).toBe(true);
        expect(wears(chip, look)).toBe(false);
      }
    });

    it('darkens only unpicked chips on hover, and never the static swatches', async () => {
      const { user } = setup({ slots: [slot(13, true), slot(14, false)] });
      const monday = within(day('2026-09-21'));
      const picked = monday.getByRole('button', { name: /1pm/ });
      await user.click(picked);

      expect(picked.className).not.toMatch(/hover:/);
      expect(monday.getByRole('button', { name: /2pm/ }).className).toContain('hover:border-text');
      for (const label of ['You’re both free', 'Ada is free']) expect(swatch(label).className).not.toMatch(/hover:/);
    });
  });

  describe('legend', () => {
    it('keys both slot styles', () => {
      setup({ slots: [slot(13, true), slot(14, false)] });
      const legend = within(screen.getByRole('list', { name: 'Legend' }));

      expect(legend.getByText('You’re both free')).toBeInTheDocument();
      expect(legend.getByText('Ada is free')).toBeInTheDocument();
    });

    it('drops the mutual key for a viewer with no schedule of their own', () => {
      setup({ viewerHasSchedule: false, slots: [slot(13, false)] });
      const legend = within(screen.getByRole('list', { name: 'Legend' }));

      expect(legend.queryByText('You’re both free')).not.toBeInTheDocument();
      expect(legend.getByText('Ada is free')).toBeInTheDocument();
    });

    it('names them by first name only', () => {
      setup({ slots: [slot(13, false)] }, 'Ada Lovelace');
      const legend = within(screen.getByRole('list', { name: 'Legend' }));

      expect(legend.getByText('Ada is free')).toBeInTheDocument();
    });

    it('is not drawn over an empty week', () => {
      setup({ slots: [] });
      expect(screen.queryByRole('list', { name: 'Legend' })).not.toBeInTheDocument();
    });
  });

  describe('what a screen reader gets', () => {
    it('says whose availability a slot is, since the border style cannot', () => {
      setup({ slots: [slot(13, true), slot(14, false)] });
      const monday = within(day('2026-09-21'));

      expect(monday.getByRole('button', { name: /1pm, you are both free/ })).toBeInTheDocument();
      expect(monday.getByRole('button', { name: /2pm, only Ada is free/ })).toBeInTheDocument();
    });

    // Before the viewer's own window opens the server cannot annotate, so neither can the label.
    it('does not say the viewer is busy when it cannot know', () => {
      setup({ slots: [{ ...slot(13), viewerIsFree: null } as never] });
      const monday = within(day('2026-09-21'));

      expect(monday.getByRole('button', { name: /1pm, Ada is free$/ })).toBeInTheDocument();
      expect(monday.queryByRole('button', { name: /only Ada is free/ })).not.toBeInTheDocument();
    });

    // The same hour recurs on every one of the seven days.
    it('qualifies each slot with its day, so names do not collide across the week', () => {
      setup({ slots: [slot(13), slot(13, true, 22)] });

      expect(screen.getByRole('button', { name: /^Today Sep 21 at 1pm/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Tue Sep 22 at 1pm/ })).toBeInTheDocument();
    });

    it('names the day group', () => {
      setup();
      expect(screen.getByRole('group', { name: 'Today Sep 21' })).toBeInTheDocument();
    });

    it('names the time in the viewer zone only, even across a large offset', () => {
      setup({ viewerTimezone: 'America/New_York', peerTimezone: 'Asia/Tokyo', slots: [slot(13)] });
      expect(screen.getByRole('button', { name: /9am, you are both free/ })).toBeInTheDocument();
    });
  });

  describe('per-day cap', () => {
    const many = [slot(12), slot(13), slot(14), slot(15), slot(16), slot(17)];

    it('shows four and offers the rest', () => {
      setup({ slots: many });
      const monday = within(day('2026-09-21'));

      expect(monday.getAllByRole('button', { name: /at \d/ })).toHaveLength(4);
      expect(monday.getByRole('button', { name: /\+2 more times on/ })).toBeInTheDocument();
    });

    it('expands to all of them', async () => {
      const { user } = setup({ slots: many });
      const monday = within(day('2026-09-21'));

      await user.click(monday.getByRole('button', { name: /\+2 more times on/ }));

      expect(monday.getAllByRole('button', { name: /at \d/ })).toHaveLength(6);
      // A toggle, so an expanded day can be put back.
      expect(monday.getByRole('button', { name: /Show less on/ })).toHaveAttribute('aria-expanded', 'true');
    });

    // Collapsing is not expanding, so the two directions must not share an intent in the data.
    it('names the expander by what a click does in each state', async () => {
      const { user } = setup({ slots: many });
      const monday = within(day('2026-09-21'));

      const expand = monday.getByRole('button', { name: /\+2 more times on/ });
      expect(expand).toHaveAttribute('data-geo-analytics-intent', 'expand_peer_availability_day');
      await user.click(expand);
      expect(monday.getByRole('button', { name: /Show less on/ })).toHaveAttribute(
        'data-geo-analytics-intent',
        'collapse_peer_availability_day'
      );
    });

    it('does not offer an expander for exactly four', () => {
      setup({ slots: many.slice(0, 4) });
      expect(within(day('2026-09-21')).queryByRole('button', { name: /more times on/ })).not.toBeInTheDocument();
    });
  });

  describe('empty days', () => {
    it('dims a day they have nothing in, rather than hiding it', () => {
      setup({ slots: [slot(13)] });

      expect(day('2026-09-22')).toHaveAttribute('data-empty');
      expect(within(day('2026-09-22')).getByText('Nothing free')).toBeInTheDocument();
      expect(day('2026-09-21')).not.toHaveAttribute('data-empty');
    });
  });

  describe('hint bar', () => {
    it('appears only when the viewer has no availability set', () => {
      setup({ viewerHasSchedule: false });
      expect(screen.getByText(/You can still see Ada’s/)).toBeInTheDocument();
    });

    it('stays out of the way when they have', () => {
      setup({ viewerHasSchedule: true });
      expect(screen.queryByText(/haven’t set your own availability/)).not.toBeInTheDocument();
    });

    // The likeliest first-run state: nobody has set a schedule yet.
    it('stays out of the way when there is no week to annotate', () => {
      setup({ viewerHasSchedule: false, peerHasSchedule: false, slots: [] });

      expect(screen.getByText('Ada hasn’t set any availability yet.')).toBeInTheDocument();
      expect(screen.queryByText(/You can still see Ada’s/)).not.toBeInTheDocument();
    });

    it('stays out of the way when they have a schedule but nothing free', () => {
      setup({ viewerHasSchedule: false, peerHasSchedule: true, slots: [] });

      expect(screen.getByText('Ada has no times free in the next 7 days.')).toBeInTheDocument();
      expect(screen.queryByText(/You can still see Ada’s/)).not.toBeInTheDocument();
    });

    it('never blocks the week', () => {
      setup({ viewerHasSchedule: false, slots: [slot(13, false)] });
      expect(screen.getAllByTestId(/^peer-day-/)).toHaveLength(7);
    });
  });

  describe('whole-person empty state', () => {
    it('says so when they have no availability at all', () => {
      setup({ slots: [], peerHasSchedule: false });

      expect(screen.getByText('Ada hasn’t set any availability yet.')).toBeInTheDocument();
      expect(screen.queryAllByTestId(/^peer-day-/)).toHaveLength(0);
    });

    it('says they have none free rather than none set, when they have a schedule', () => {
      setup({ slots: [], peerHasSchedule: true });

      expect(screen.queryByText(/hasn’t set any availability/)).not.toBeInTheDocument();
      expect(screen.getByText('Ada has no times free in the next 7 days.')).toBeInTheDocument();
    });
  });

  // Europe leaves summer time a week before the US in 2026, so a week spanning Oct 25 holds a
  // +6 offset and a +5 one. Reading one slot's offset as the week's got both of these wrong.
  describe('a week that crosses a DST boundary', () => {
    const OCTOBER = new Date('2026-10-22T15:00:00Z');
    const straddling = (overrides: Partial<PeerSchedule> = {}) =>
      render(
        <PeerAvailabilityView
          schedule={schedule({
            viewerTimezone: 'America/New_York',
            peerTimezone: 'Europe/Berlin',
            slots: [
              { start: '2026-10-23T17:00:00Z', end: '2026-10-23T17:30:00Z', viewerIsFree: true },
              { start: '2026-10-26T17:00:00Z', end: '2026-10-26T17:30:00Z', viewerIsFree: true },
            ],
            ...overrides,
          })}
          peerName="Ada"
          now={OCTOBER}
        />
      );

    it('does not present one offset as the whole week', () => {
      straddling();
      expect(screen.getByText(/Ada is in Europe\/Berlin\.$/)).toBeInTheDocument();
      expect(screen.queryByText(/hrs\./)).not.toBeInTheDocument();
    });

    it('still names the offset when every slot agrees on it', () => {
      straddling({ slots: [{ start: '2026-10-23T17:00:00Z', end: '2026-10-23T17:30:00Z', viewerIsFree: true }] });
      expect(screen.getByText(/Ada is in Europe\/Berlin, \+6 hrs\./)).toBeInTheDocument();
    });
  });

  // A second clock on every chip read as noise, so the viewer's own is the only one shown.
  describe('times on a chip', () => {
    it('shows only the viewer time when the peer is far east', () => {
      setup({ viewerTimezone: 'America/New_York', peerTimezone: 'Asia/Tokyo', slots: [slot(13)] });
      // 13:00Z is 9am in New York and 10pm in Tokyo.
      const chip = screen.getByRole('button', { name: /9am/ });
      expect(chip.textContent).toBe('9am');
      expect(chip.getAttribute('aria-label')).not.toMatch(/10pm/);
    });

    it('shows only the viewer time when the peer is far west', () => {
      // A Tokyo viewer is already on the 22nd at the fixed NOW, so the slot has to be too.
      setup({ viewerTimezone: 'Asia/Tokyo', peerTimezone: 'America/New_York', slots: [slot(13, true, 22)] });
      const chip = screen.getByRole('button', { name: /10pm/ });
      expect(chip.textContent).toBe('10pm');
      expect(chip.getAttribute('aria-label')).not.toMatch(/9am/);
    });
  });

  it('renders no absolute instant anywhere — they are for comparing, not for reading', () => {
    // Named zones rather than the fixture's UTC, which the header prints as a zone name.
    const { container } = setup({
      viewerTimezone: 'America/New_York',
      peerTimezone: 'Europe/Berlin',
      slots: [slot(13), slot(14)],
    });
    expect(container.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}|T\d{2}:\d{2}|Z\b|UTC/);
  });
});

describe('booking a slot', () => {
  it('renders no action at all without a booking caller', () => {
    setup({ slots: [slot(13)] });
    expect(screen.queryByRole('button', { name: 'Send request' })).not.toBeInTheDocument();
  });

  it('sends the picked slot, and not before one is picked', async () => {
    const book = booking();
    const { user } = setupBooking(book, { slots: [slot(16), slot(17)] });

    const request = screen.getByRole('button', { name: 'Send request' });
    expect(request).toBeDisabled();

    await user.click(within(day('2026-09-21')).getByRole('button', { name: /5pm/ }));
    await user.click(request);

    expect(book.onRequest).toHaveBeenCalledTimes(1);
    // The instant, not its spelling: the view normalizes and would otherwise fail on the `.000`.
    const sent = (book.onRequest as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(new Date(sent).getTime()).toBe(new Date('2026-09-21T17:00:00Z').getTime());
  });

  // The caller confirms the request after this week has closed, so it has to be told the zone the
  // chip was named in or its confirmation can name a different time.
  it('sends the zone the week was drawn in with the pick', async () => {
    const book = booking();
    const { user } = setupBooking(book, { viewerTimezone: 'America/New_York', slots: [slot(16)] });

    // 16:00Z is noon in New York.
    await user.click(within(day('2026-09-21')).getByRole('button', { name: /12pm/ }));
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    expect((book.onRequest as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual({
      viewerIsFree: true,
      viewerTimezone: 'America/New_York',
    });
  });

  it('keeps one pick at a time, so the request cannot mean two times', async () => {
    const { user } = setupBooking(booking(), { slots: [slot(16), slot(17)] });
    const first = within(day('2026-09-21')).getByRole('button', { name: /4pm/ });
    const second = within(day('2026-09-21')).getByRole('button', { name: /5pm/ });

    await user.click(first);
    await user.click(second);

    expect(first).toHaveAttribute('aria-pressed', 'false');
    expect(second).toHaveAttribute('aria-pressed', 'true');
  });

  it('reports a refusal rather than looking like nothing happened', () => {
    setupBooking(booking({ error: 'Clashes with a debate at 2pm.' }));
    expect(screen.getByText('Clashes with a debate at 2pm.')).toBeInTheDocument();
  });
});

describe('what the footer has to say', () => {
  // In the grid's zone rather than the browser's, so the footer cannot contradict the chip.
  it('names the picked time in the viewer zone only', async () => {
    const { user } = setupBooking(booking(), {
      viewerTimezone: 'America/New_York',
      peerTimezone: 'Asia/Tokyo',
      slots: [slot(16)],
    });
    // 16:00Z is noon in New York.
    await user.click(within(day('2026-09-21')).getByRole('button', { name: /12pm/ }));

    expect(screen.getByText('Selected time')).toBeInTheDocument();
    expect(screen.getByText('Mon, Sep 21 · 12pm')).toBeInTheDocument();
    expect(screen.queryByText(/Ada.s time:/)).not.toBeInTheDocument();
  });

  it('says an outside-your-week slot is a one-off', async () => {
    const { user } = setupBooking(booking(), { slots: [slot(16, false)] });
    await user.click(within(day('2026-09-21')).getByRole('button', { name: /4pm/ }));

    expect(screen.getByText(/doesn.t change your availability/)).toBeInTheDocument();
  });

  it('says nothing of the sort for a slot you are free for', async () => {
    const { user } = setupBooking(booking(), { slots: [slot(16, true)] });
    await user.click(within(day('2026-09-21')).getByRole('button', { name: /4pm/ }));

    expect(screen.queryByText(/doesn.t change your availability/)).not.toBeInTheDocument();
  });
});

describe('a refused invitation', () => {
  const LIMIT =
    'you have 100 invitations to this person waiting for an answer; wait for some to be answered before sending more';

  it('shows the refusal under an outside-your-week slot, and Send stays usable', async () => {
    const { user } = setupBooking(booking({ error: LIMIT }), { slots: [slot(16, false)] });
    await user.click(within(day('2026-09-21')).getByRole('button', { name: /4pm/ }));

    expect(screen.getByText(LIMIT)).toBeInTheDocument();
    expect(screen.getByText(/doesn.t change your availability/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled();
  });

  it('shows the refusal in the free-time footer of an empty week', () => {
    setupBooking(booking({ error: LIMIT }), { peerHasSchedule: false, slots: [] });

    expect(screen.getByText(LIMIT)).toBeInTheDocument();
  });
});

describe('a week with nothing in it', () => {
  it('offers a time anyway rather than walling the viewer off', async () => {
    const book = booking();
    const { user } = setupBooking(book, { peerHasSchedule: false, slots: [] });

    expect(screen.getByText(/hasn.t set any availability yet/)).toBeInTheDocument();
    await user.type(screen.getByLabelText('Time to request'), '2026-09-22T09:00');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    expect(book.onRequest).toHaveBeenCalledTimes(1);
    // Read in the viewer's zone, UTC here, whatever zone the machine running this is in.
    expect(new Date((book.onRequest as ReturnType<typeof vi.fn>).mock.calls[0][0]).toISOString()).toBe(
      '2026-09-22T09:00:00.000Z'
    );
  });

  // The header says every time is in the viewer's zone, and the confirmation is formatted in it, so
  // a typed time has to mean the same zone. Kathmandu's +5:45 is nobody's machine zone.
  describe('in a viewer zone other than the browser one', () => {
    const viewerTimezone = 'Asia/Kathmandu';

    it('reads the typed time in that zone', async () => {
      const book = booking();
      const { user } = setupBooking(book, { viewerTimezone, peerHasSchedule: false, slots: [] });

      await user.type(screen.getByLabelText('Time to request'), '2026-09-22T09:00');
      await user.click(screen.getByRole('button', { name: 'Send request' }));

      expect(new Date((book.onRequest as ReturnType<typeof vi.fn>).mock.calls[0][0]).toISOString()).toBe(
        '2026-09-22T03:15:00.000Z'
      );
      expect((book.onRequest as ReturnType<typeof vi.fn>).mock.calls[0][1]).toEqual({
        viewerIsFree: null,
        viewerTimezone,
      });
    });

    it('bounds the input at now in that zone', () => {
      setupBooking(booking(), { viewerTimezone, peerHasSchedule: false, slots: [] });
      // NOW is 08:00Z, which is 13:45 in Kathmandu.
      expect(screen.getByLabelText('Time to request')).toHaveAttribute('min', '2026-09-21T13:45');
    });

    it('confirms the time that was typed', () => {
      const message = requestSentMessage({ startsAt: '2026-09-22T03:15:00.000Z', peerName: 'Ada', viewerTimezone });
      expect(message).toMatch(/^Requested .*9:00.*Ada has to accept before the room is booked\.$/);
    });
  });

  it('stays read-only without a booking caller', () => {
    setup({ peerHasSchedule: false, slots: [] });
    expect(screen.queryByLabelText('Time to request')).not.toBeInTheDocument();
  });
});

describe('zone line', () => {
  const ZONE = 'Times shown in your zone, UTC. Ada is in UTC, same time as you.';

  it('stays with the calendar when a time is picked', async () => {
    const { user } = setupBooking(booking(), { slots: [slot(16)] });
    expect(screen.getByText(ZONE)).toBeInTheDocument();
    expect(screen.queryByText('Pick a time above.')).not.toBeInTheDocument();

    await user.click(within(day('2026-09-21')).getByRole('button', { name: /4pm/ }));
    expect(screen.getByText(ZONE)).toBeInTheDocument();
  });

  it('still shows without a footer to sit in', () => {
    setup({ slots: [slot(16)] });
    expect(screen.getByText(ZONE)).toBeInTheDocument();
  });
});

describe('disagreement line', () => {
  const renderWith = (disagreementCount: number | null) =>
    render(
      <PeerAvailabilityView
        schedule={schedule({ slots: [slot(16)] })}
        peerName="Ada Lovelace"
        now={NOW}
        disagreementCount={disagreementCount}
      />
    );

  it('says how many claims they disagree on and that the room picks one', () => {
    renderWith(12);
    expect(
      screen.getByText(
        'You and Ada disagree on 12 claims. When you join the debate room, you can discuss what claim to debate first.'
      )
    ).toBeInTheDocument();
  });

  it('is singular for one claim', () => {
    renderWith(1);
    expect(screen.getByText(/disagree on 1 claim\./)).toBeInTheDocument();
  });

  it.each([null, 0])('keeps only the room sentence when the count is %s', count => {
    renderWith(count);
    expect(
      screen.getByText('When you join the debate room, you can discuss what claim to debate first.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/disagree on/)).not.toBeInTheDocument();
  });
});

describe('times that have already gone', () => {
  // The week starts at today's midnight, so its early slots are gone before it opens. They are
  // left out rather than drawn disabled, booking or not.
  const AFTERNOON = new Date('2026-09-21T15:00:00Z');
  const renderAt = (props: Partial<React.ComponentProps<typeof PeerAvailabilityView>> & { slots: PeerSlot[] }) => {
    const { slots, ...rest } = props;
    return render(<PeerAvailabilityView schedule={schedule({ slots })} peerName="Ada" now={AFTERNOON} {...rest} />);
  };

  it('leaves them out of today', () => {
    renderAt({ booking: booking(), slots: [slot(13), slot(15), slot(16)] });
    const today = within(day('2026-09-21'));

    expect(today.queryByRole('button', { name: /1pm/ })).not.toBeInTheDocument();
    // Exactly now has already started, so it is gone too.
    expect(today.queryByRole('button', { name: /3pm/ })).not.toBeInTheDocument();
    expect(today.getByRole('button', { name: /4pm/ })).toBeInTheDocument();
  });

  it('leaves them out of a read-only week too', () => {
    renderAt({ slots: [slot(13), slot(16, true, 22)] });
    expect(within(day('2026-09-21')).getByText('Nothing free')).toBeInTheDocument();
  });

  it('shows the empty week when every slot has gone', () => {
    renderAt({ slots: [slot(9), slot(13)] });
    expect(screen.getByText('Ada has no times free in the next 7 days.')).toBeInTheDocument();
  });

  it('does not seed a preselected time that has gone', () => {
    renderAt({ booking: booking(), initialSelectedStart: '2026-09-21T13:00:00Z', slots: [slot(13), slot(16)] });
    expect(screen.getByText('Times shown in your zone, UTC. Ada is in UTC, same time as you.')).toBeInTheDocument();
  });

  // An open modal does not re-render as time passes, so a time that was ahead when picked can be
  // gone by the click.
  it('refuses a picked time that has gone by the time Send is pressed', async () => {
    // The real clock rather than a pinned `now`: only `Date` is faked, so `userEvent` still runs.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      const book = booking();
      const user = userEvent.setup();
      render(<PeerAvailabilityView schedule={schedule({ slots: [slot(16)] })} peerName="Ada" booking={book} />);
      await user.click(within(day('2026-09-21')).getByRole('button', { name: /4pm/ }));

      vi.setSystemTime(new Date('2026-09-21T16:05:00Z'));
      await user.click(screen.getByRole('button', { name: 'Send request' }));

      expect(book.onRequest).not.toHaveBeenCalled();
      expect(screen.getByText(/already passed/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops that notice once another time is picked', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      const user = userEvent.setup();
      render(
        <PeerAvailabilityView schedule={schedule({ slots: [slot(16), slot(18)] })} peerName="Ada" booking={booking()} />
      );
      await user.click(within(day('2026-09-21')).getByRole('button', { name: /4pm/ }));
      vi.setSystemTime(new Date('2026-09-21T16:05:00Z'));
      await user.click(screen.getByRole('button', { name: 'Send request' }));
      expect(screen.getByText(/already passed/)).toBeInTheDocument();

      await user.click(within(day('2026-09-21')).getByRole('button', { name: /6pm/ }));

      expect(screen.queryByText(/already passed/)).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('will not send a past time typed into the free-time field', async () => {
    const book = booking();
    const { user } = setupBooking(book, { peerHasSchedule: false, slots: [] });

    await user.type(screen.getByLabelText('Time to request'), '2026-09-20T09:00');

    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();
    expect(book.onRequest).not.toHaveBeenCalled();
  });
});

// GEO-3429: moving a debate says which one, marks its time, and offers a way out when none work.
describe('moving a debate', () => {
  const moving = (overrides: Partial<PeerAvailabilityBooking> = {}) =>
    booking({ mode: 'reschedule', moving: { startsAt: '2026-09-22T17:00:00Z', agreed: true }, ...overrides });

  it('names the debate and its time above the week, and what proposing does to it', () => {
    setupBooking(moving());

    const card = screen.getByRole('region', { name: 'Moving your debate with Ada' });
    expect(card).toHaveTextContent('Currently: Tue, Sep 22, 5pm');
    expect(card).toHaveTextContent(
      'Proposing a new time cancels 5pm right away and tells Ada. The new time is booked once they accept.'
    );
    // Before the week's own heading.
    expect(card.compareDocumentPosition(screen.getByRole('heading', { name: 'When Ada is free' }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  });

  it('says an unanswered request is only replaced', () => {
    setupBooking(moving({ moving: { startsAt: '2026-09-22T17:00:00Z', agreed: false } }));
    expect(screen.getByRole('region', { name: 'Moving your debate with Ada' })).toHaveTextContent(
      'Proposing a new time replaces 5pm. Nothing is booked until Ada accepts.'
    );
  });

  it('marks the current time in its day, where it cannot be picked', () => {
    setupBooking(moving(), { slots: [slot(16, true, 22), slot(18, true, 22)] });

    const tuesday = within(day('2026-09-22'));
    const current = tuesday.getByLabelText(/at 5pm, the current time$/);
    expect(current.tagName).not.toBe('BUTTON');
    expect(current).toHaveTextContent('5pm · current');
    // In time order among the chips that can be picked.
    expect(tuesday.getAllByText(/^(4pm|5pm|6pm)$/).map(node => node.textContent)).toEqual(['4pm', '5pm', '6pm']);
  });

  it("marks one of their free times as current rather than drawing it twice, and won't pick it", () => {
    setupBooking(moving({ moving: { startsAt: '2026-09-22T16:00:00Z', agreed: true } }), {
      slots: [slot(16, true, 22), slot(18, true, 22)],
    });

    const tuesday = within(day('2026-09-22'));
    expect(tuesday.getAllByText('4pm')).toHaveLength(1);
    expect(tuesday.queryByRole('button', { name: /at 4pm/ })).not.toBeInTheDocument();
  });

  it('offers only the starts an hour-long debate fits from (GEO-3544)', () => {
    const halfPast = (hour: number): PeerSlot => ({
      start: `2026-09-23T${hour}:30:00Z`,
      end: `2026-09-23T${hour + 1}:00:00Z`,
      viewerIsFree: true,
    });
    // Free 1pm–2pm, and 3pm alone.
    const slots = [slot(13, true, 23), halfPast(13), slot(15, true, 23)];
    const wednesday = () => within(day('2026-09-23'));

    setupBooking(moving({ minutes: 60 }), { slots });
    expect(wednesday().getByRole('button', { name: /at 1pm/ })).toBeInTheDocument();
    expect(wednesday().queryByRole('button', { name: /at 1:30pm/ })).not.toBeInTheDocument();
    expect(wednesday().queryByRole('button', { name: /at 3pm/ })).not.toBeInTheDocument();
    cleanup();

    // A half-hour debate still sees every one.
    setupBooking(moving(), { slots });
    expect(wednesday().getAllByRole('button', { name: /at (1pm|1:30pm|3pm)/ })).toHaveLength(3);
  });

  it('offers moving an hour half an hour later, into its own held time (GEO-3544)', () => {
    // Booked 1:30–2:30pm, which geo-chat leaves out of their week; they are free at 1 and 2:30 too.
    setupBooking(moving({ moving: { startsAt: '2026-09-23T13:30:00Z', agreed: true }, minutes: 60 }), {
      slots: [slot(13, true, 23), { start: '2026-09-23T14:30:00Z', end: '2026-09-23T15:00:00Z', viewerIsFree: true }],
    });
    const wednesday = within(day('2026-09-23'));
    expect(wednesday.getByRole('button', { name: /at 1pm/ })).toBeInTheDocument();
    expect(wednesday.getByRole('button', { name: /at 2pm/ })).toBeInTheDocument();
    // Its own start stays the current time, not an offer.
    expect(wednesday.queryByRole('button', { name: /at 1:30pm/ })).not.toBeInTheDocument();
    expect(wednesday.getByLabelText(/at 1:30pm, the current time$/)).toBeInTheDocument();
  });

  it('does not offer a start inside the held hour once it has passed', () => {
    // Booked 7:30–8:30am today; it is 8am, so its second half-hour is no longer a start.
    setupBooking(moving({ moving: { startsAt: '2026-09-21T07:30:00Z', agreed: true }, minutes: 60 }), {
      slots: [{ start: '2026-09-21T08:30:00Z', end: '2026-09-21T09:00:00Z', viewerIsFree: true }, slot(9)],
    });
    const monday = within(day('2026-09-21'));
    expect(monday.getByRole('button', { name: /at 8:30am/ })).toBeInTheDocument();
    expect(monday.queryByRole('button', { name: /at 8am/ })).not.toBeInTheDocument();
  });

  it('says no whole hour is free, not no time, when only half-hours are (GEO-3544)', () => {
    setupBooking(moving({ minutes: 60 }), { slots: [slot(13, true, 23), slot(15, true, 23)] });
    expect(screen.getByText('Ada has no whole hour free in the next 7 days.')).toBeInTheDocument();
  });

  it('says the week has nothing free when the only time is the current one', () => {
    setupBooking(moving({ moving: { startsAt: '2026-09-22T16:00:00Z', agreed: true } }), {
      slots: [slot(16, true, 22)],
    });
    expect(screen.getByText('Ada has no times free in the next 7 days.')).toBeInTheDocument();
  });

  it('marks nothing outside reschedule mode', () => {
    setupBooking(booking({ moving: { startsAt: '2026-09-22T17:00:00Z', agreed: true } }));
    expect(screen.queryByRole('region', { name: /Moving your debate/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/the current time$/)).not.toBeInTheDocument();
  });

  it('offers None of these work under the week, and under an empty one', async () => {
    const onPress = vi.fn();
    const { user } = setupBooking(moving({ noTimeWorks: { action: 'cancel', onPress, pending: false, error: null } }));

    await user.click(screen.getByRole('button', { name: 'Cancel and ask Ada to pick a time' }));
    expect(onPress).toHaveBeenCalledTimes(1);

    cleanup();
    setupBooking(moving({ noTimeWorks: { action: 'cancel', onPress, pending: false, error: null } }), { slots: [] });
    expect(screen.getByRole('button', { name: 'Cancel and ask Ada to pick a time' })).toBeInTheDocument();
  });

  // Review of #2979: the time being moved never hides behind "+N more".
  it('names the decline before asking an unanswered invite to pick a time', async () => {
    const onPress = vi.fn();
    const { user } = setupBooking(
      moving({
        moving: { startsAt: '2026-09-22T17:00:00Z', agreed: false },
        noTimeWorks: { action: 'decline', onPress, pending: false, error: null },
      })
    );
    await user.click(screen.getByRole('button', { name: 'Decline and ask Ada to pick a time' }));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('keeps the current time among the chips before the expander', () => {
    setupBooking(moving({ moving: { startsAt: '2026-09-22T17:00:00Z', agreed: true } }), {
      slots: [9, 10, 11, 12, 13].map(hour => slot(hour, true, 22)),
    });

    const tuesday = within(day('2026-09-22'));
    expect(tuesday.getByLabelText(/at 5pm, the current time$/)).toBeInTheDocument();
    expect(tuesday.getByRole('button', { name: /^\+2 more times/ })).toBeInTheDocument();
  });

  it('opens a day on a picked slot the current time pushed past the fold', () => {
    render(
      <PeerAvailabilityView
        schedule={schedule({ slots: [9, 10, 11, 12, 13].map(hour => slot(hour, true, 22)) })}
        peerName="Ada"
        now={NOW}
        booking={moving({ moving: { startsAt: '2026-09-22T17:00:00Z', agreed: true } })}
        initialSelectedStart="2026-09-22T12:00:00Z"
      />
    );

    const tuesday = within(day('2026-09-22'));
    expect(tuesday.getByRole('button', { name: /at 12pm/ })).toHaveAttribute('aria-pressed', 'true');
    expect(tuesday.getByRole('button', { name: /^Show less/ })).toBeInTheDocument();
  });

  it('opens the day when the time being moved lands after a pick and pushes it past the fold', async () => {
    const slots = [9, 10, 11, 12, 13].map(hour => slot(hour, true, 22));
    const view = (book: PeerAvailabilityBooking) => (
      <PeerAvailabilityView schedule={schedule({ slots })} peerName="Ada" now={NOW} booking={book} />
    );
    const user = userEvent.setup();
    const { rerender } = render(view(moving({ moving: null })));
    await user.click(within(day('2026-09-22')).getByRole('button', { name: /at 12pm/ }));

    rerender(view(moving({ moving: { startsAt: '2026-09-22T17:00:00Z', agreed: true } })));

    expect(within(day('2026-09-22')).getByRole('button', { name: /at 12pm/ })).toHaveAttribute('aria-pressed', 'true');
  });

  // Review of #2979, round 4.
  it('will not propose a pick that turned out to be the time being moved', async () => {
    const slots = [16, 18].map(hour => slot(hour, true, 22));
    const view = (book: PeerAvailabilityBooking) => (
      <PeerAvailabilityView schedule={schedule({ slots })} peerName="Ada" now={NOW} booking={book} />
    );
    const user = userEvent.setup();
    const { rerender } = render(view(moving({ moving: null })));
    await user.click(within(day('2026-09-22')).getByRole('button', { name: /at 4pm/ }));
    expect(screen.getByRole('button', { name: 'Propose new time' })).toBeEnabled();

    rerender(view(moving({ moving: { startsAt: '2026-09-22T16:00:00Z', agreed: true } })));

    expect(screen.getByRole('button', { name: 'Propose new time' })).toBeDisabled();
  });

  it('still opens the day for a new pick hidden after the viewer folded it', async () => {
    const slots = [9, 10, 11, 12, 13].map(hour => slot(hour, true, 22));
    const view = (book: PeerAvailabilityBooking) => (
      <PeerAvailabilityView schedule={schedule({ slots })} peerName="Ada" now={NOW} booking={book} />
    );
    const user = userEvent.setup();
    const { rerender } = render(view(moving({ moving: null })));
    const tuesday = () => within(day('2026-09-22'));
    await user.click(tuesday().getByRole('button', { name: /^\+1 more times/ }));
    await user.click(tuesday().getByRole('button', { name: /^Show less/ }));
    await user.click(tuesday().getByRole('button', { name: /at 12pm/ }));

    rerender(view(moving({ moving: { startsAt: '2026-09-22T17:00:00Z', agreed: true } })));

    expect(tuesday().getByRole('button', { name: /at 12pm/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps a day folded for the pick the viewer folded it with', async () => {
    render(
      <PeerAvailabilityView
        schedule={schedule({ slots: [9, 10, 11, 12, 13].map(hour => slot(hour, true, 22)) })}
        peerName="Ada"
        now={NOW}
        booking={moving({ moving: { startsAt: '2026-09-22T17:00:00Z', agreed: true } })}
        initialSelectedStart="2026-09-22T12:00:00Z"
      />
    );
    const tuesday = within(day('2026-09-22'));
    await userEvent.setup().click(tuesday.getByRole('button', { name: /^Show less/ }));
    expect(tuesday.queryByRole('button', { name: /at 12pm/ })).not.toBeInTheDocument();
  });

  it('holds both actions while the other is in flight', async () => {
    const { user } = setupBooking(
      moving({
        disabled: true,
        noTimeWorks: { action: 'cancel', onPress: vi.fn(), pending: false, disabled: true, error: null },
      }),
      { slots: [slot(16, true, 22)] }
    );
    await user.click(screen.getByRole('button', { name: /at 4pm/ }));
    expect(screen.getByRole('button', { name: 'Propose new time' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel and ask Ada to pick a time' })).toBeDisabled();
  });

  it('shows it sending, and why it failed', () => {
    setupBooking(
      moving({
        noTimeWorks: { action: 'cancel', onPress: vi.fn(), pending: true, error: 'This debate is no longer on.' },
      })
    );
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled();
    expect(screen.getByText('This debate is no longer on.')).toBeInTheDocument();
  });
});

// GEO-4008: a new request can be a half-hour or an hour, picked above the week.
describe('choosing a length', () => {
  const halfPast = (hour: number, viewerIsFree = true): PeerSlot => ({
    start: `2026-09-23T${hour}:30:00Z`,
    end: `2026-09-23T${hour + 1}:00:00Z`,
    viewerIsFree,
  });
  // Wednesday: free 1pm–2pm, and 3pm alone.
  const slots = [slot(13, true, 23), halfPast(13), slot(15, true, 23)];
  const wednesday = () => within(day('2026-09-23'));

  /** The modal's side of it: the length lives with the caller, which re-renders the week. */
  function Choosing({
    book = {},
    overrides = { slots },
    initialSelectedStart = null,
  }: {
    book?: Partial<PeerAvailabilityBooking>;
    overrides?: Partial<PeerSchedule>;
    initialSelectedStart?: string | null;
  }) {
    const [length, setLength] = React.useState<30 | 60>(30);
    return (
      <PeerAvailabilityView
        schedule={schedule(overrides)}
        peerName="Ada"
        now={NOW}
        initialSelectedStart={initialSelectedStart}
        booking={booking({ minutes: length, lengthChoice: { value: length, onChange: setLength }, ...book })}
      />
    );
  }
  const setupChoosing = (props: React.ComponentProps<typeof Choosing> = {}) => ({
    user: userEvent.setup(),
    ...render(<Choosing {...props} />),
  });
  const lengthGroup = () => screen.getByRole('radiogroup', { name: 'Debate length' });

  it('offers 30 min or 1 hour under a visible Length label, 30 min first', () => {
    setupChoosing();

    expect(screen.getByText('Length')).toBeInTheDocument();
    expect(within(lengthGroup()).getByRole('radio', { name: '30 min' })).toHaveAttribute('aria-checked', 'true');
    expect(within(lengthGroup()).getByRole('radio', { name: '1 hour' })).toHaveAttribute('aria-checked', 'false');
    expect(within(lengthGroup()).getByRole('radio', { name: '1 hour' })).toHaveAttribute(
      'data-geo-analytics-intent',
      'choose_debate_length'
    );
  });

  it('shows no length choice when moving a debate, or on a read-only week', () => {
    setupBooking(booking({ mode: 'reschedule', minutes: 60 }), { slots });
    expect(screen.queryByRole('radiogroup', { name: 'Debate length' })).not.toBeInTheDocument();
    cleanup();

    setup({ slots });
    expect(screen.queryByRole('radiogroup', { name: 'Debate length' })).not.toBeInTheDocument();
  });

  it('offers only the starts a whole hour fits from at 1 hour, and every half-hour back at 30 min', async () => {
    const { user } = setupChoosing();
    expect(wednesday().getAllByRole('button', { name: /at (1pm|1:30pm|3pm)/ })).toHaveLength(3);

    await user.click(screen.getByRole('radio', { name: '1 hour' }));
    expect(wednesday().getByRole('button', { name: /at 1pm/ })).toBeInTheDocument();
    // 1:30 runs into 2, and 3 into 3:30, which they are not free for.
    expect(wednesday().queryByRole('button', { name: /at 1:30pm/ })).not.toBeInTheDocument();
    expect(wednesday().queryByRole('button', { name: /at 3pm/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: '30 min' }));
    expect(wednesday().getAllByRole('button', { name: /at (1pm|1:30pm|3pm)/ })).toHaveLength(3);
  });

  it('marks an hour mutual only when the viewer is free for all of it', async () => {
    const { user } = setupChoosing({
      overrides: { slots: [slot(13, true, 23), halfPast(13, false)] },
    });
    await user.click(screen.getByRole('radio', { name: '1 hour' }));
    await user.click(wednesday().getByRole('button', { name: /at 1pm/ }));

    expect(screen.getByText(/This is outside the times you set/)).toBeInTheDocument();
  });

  it('names the length beside the picked time', async () => {
    const { user } = setupChoosing();
    await user.click(wednesday().getByRole('button', { name: /at 1pm/ }));
    expect(screen.getByText('Wed, Sep 23 · 1pm · 30 min')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: '1 hour' }));
    expect(screen.getByText('Wed, Sep 23 · 1pm · 1 hour')).toBeInTheDocument();
  });

  it('unselects a time with no free hour after it, says why, and brings it back at 30 min', async () => {
    const book = { onRequest: vi.fn() };
    const { user } = setupChoosing({ book });
    await user.click(wednesday().getByRole('button', { name: /at 3pm/ }));
    expect(screen.getByText('Wed, Sep 23 · 3pm · 30 min')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: '1 hour' }));
    expect(screen.queryByText('Selected time')).not.toBeInTheDocument();
    expect(screen.getByText('That time doesn’t have a free hour. Pick another time.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeDisabled();

    await user.click(screen.getByRole('radio', { name: '30 min' }));
    expect(screen.getByText('Wed, Sep 23 · 3pm · 30 min')).toBeInTheDocument();
    expect(screen.queryByText(/doesn.t have a free hour/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled();
  });

  it('keeps a time that fits an hour selected, with no hint', async () => {
    const { user } = setupChoosing();
    await user.click(wednesday().getByRole('button', { name: /at 1pm/ }));
    await user.click(screen.getByRole('radio', { name: '1 hour' }));

    expect(screen.getByText('Selected time')).toBeInTheDocument();
    expect(screen.queryByText(/doesn.t have a free hour/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send request' })).toBeEnabled();
  });

  it('stays on an empty hour week, so 30 min is still in reach', async () => {
    const { user } = setupChoosing({ overrides: { slots: [slot(13, true, 23), slot(15, true, 23)] } });
    await user.click(screen.getByRole('radio', { name: '1 hour' }));

    expect(screen.getByText('Ada has no whole hour free in the next 7 days.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '30 min' }));
    expect(wednesday().getAllByRole('button', { name: /at (1pm|3pm)/ })).toHaveLength(2);
  });

  it('names no length while the debate being moved has not loaded', async () => {
    const { user } = setupBooking(booking({ mode: 'reschedule', minutes: undefined }), { slots });
    await user.click(wednesday().getByRole('button', { name: /at 1pm/ }));
    expect(screen.getByText('Wed, Sep 23 · 1pm')).toBeInTheDocument();
  });

  it('names the length in the confirmation, for a request and a move', () => {
    const at = (mode: 'request' | 'reschedule', minutes?: number) =>
      requestSentMessage({ mode, startsAt: '2026-09-23T13:00:00Z', peerName: 'Ada', viewerTimezone: 'UTC', minutes });

    // The time is spelled by `formatViewerInstant`, whose locale default varies; the length follows it.
    const when = formatViewerInstant('2026-09-23T13:00:00Z', 'UTC');
    expect(at('request', 60)).toBe(`Requested ${when} for 1 hour. Ada has to accept before the room is booked.`);
    expect(at('request', 30)).toBe(`Requested ${when} for 30 min. Ada has to accept before the room is booked.`);
    expect(at('reschedule', 60)).toBe(
      `Proposed ${when} for 1 hour instead. Ada has to accept the new time before the room is booked.`
    );
    // Without a length it reads as it always has.
    expect(at('request')).toBe(`Requested ${when}. Ada has to accept before the room is booked.`);
  });
});
