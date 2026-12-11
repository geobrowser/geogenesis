'use client';

import * as React from 'react';

import { feedHeadHeightPx } from '~/partials/feed/feed-head-height';

/**
 * The one feed card playing, app-wide (GEO-3867).
 *
 * Each feed card decides for itself whether it is in view enough to play, with hysteresis (see
 * `DebateExploreFeedCard`), so two cards can both qualify at once: the one scrolling out has not
 * fallen to its lower threshold yet when the next reaches its upper one. Muted that was harmless.
 * With sound on it played two debates over each other. So a card that qualifies is only a
 * candidate, and of the candidates the one nearest the middle of the screen plays, as the debates
 * app's feed keeps a single `playing` card.
 *
 * The current card keeps playing until another is clearly nearer the middle ({@link HANDOVER_PX}),
 * so two cards straddling it do not trade playback on every scroll frame.
 *
 * A press on a card asks for it ({@link requestFeedPlayback}, GEO-3967): the pressed card plays as
 * soon as it is a candidate, even while another is nearer the middle, which is what happens on a
 * phone where two cards fit on screen, or at the end of the feed, which cannot be centered. The
 * request lasts until the card stops being a candidate or leaves the screen, or the viewer scrolls
 * by hand (the press's own scroll into view does not count). The whole rule is in {@link elect}:
 * the requested card if it is a candidate; else the current card if it is within the handover
 * margin of the nearest; else the nearest; equal distances go to the card first in the page.
 *
 * A candidate's video must also be showing under the feed's head: 60% to start, 40% to keep playing (the
 * card's own thresholds, on its video rather than the whole card). So a debate whose video has
 * scrolled away while a claim card holds the middle stops, though its footer is still in view.
 */
const HANDOVER_PX = 24;
const PLAY_RATIO = 0.6;
const KEEP_RATIO = 0.4;

const candidates = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
let playing: string | null = null;
let requested: string | null = null;
// The viewer has moved the page by hand since the last press: its next scroll ends the request.
let scrollingByHand = false;
let frame = 0;

// `head`: the height of the head over the feed (`--app-head-height`, as the snap uses).
function distanceFromMiddle(element: HTMLElement, head: number) {
  const rect = element.getBoundingClientRect();
  // The middle of what the head leaves showing.
  const middle = (head + window.innerHeight) / 2;
  return Math.abs(rect.top + rect.height / 2 - middle);
}

/** How much of the card's video shows under the feed's head, of as much as could. 1 where unmeasured. */
function videoShowing(element: HTMLElement, head: number) {
  const box = element.querySelector<HTMLElement>('[data-debate-card-media]') ?? element;
  const rect = box.getBoundingClientRect();
  if (rect.height <= 0) return 1;
  const shown = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, head);
  return Math.max(0, shown) / Math.min(rect.height, window.innerHeight - head);
}

function elect() {
  frame = 0;
  let next: string | null = null;
  let nearest = Infinity;
  let nearestElement: HTMLElement | null = null;
  let currentDistance: number | null = null;
  for (const [owner, element] of candidates) {
    const head = feedHeadHeightPx(element);
    if (videoShowing(element, head) < (owner === playing ? KEEP_RATIO : PLAY_RATIO)) continue;
    const distance = distanceFromMiddle(element, head);
    if (owner === playing) currentDistance = distance;
    const tieGoesHere =
      distance === nearest &&
      nearestElement !== null &&
      (element.compareDocumentPosition(nearestElement) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    if (distance < nearest || tieGoesHere) {
      next = owner;
      nearest = distance;
      nearestElement = element;
    }
  }
  if (currentDistance !== null && next !== playing && currentDistance - nearest <= HANDOVER_PX) next = playing;
  if (requested !== null && candidates.has(requested)) next = requested;
  if (next === playing) return;
  playing = next;
  for (const listener of listeners) listener();
}

function onViewportChange(event?: Event) {
  if (event?.type === 'scroll' && scrollingByHand && requested !== null) {
    scrollingByHand = false;
    clearRequest(requested);
  }
  if (frame || candidates.size === 0) return;
  frame = window.requestAnimationFrame(elect);
}

function register(owner: string, element: HTMLElement) {
  if (candidates.size === 0) {
    window.addEventListener('scroll', onViewportChange, { passive: true });
    window.addEventListener('resize', onViewportChange);
  }
  candidates.set(owner, element);
  elect();
}

function unregister(owner: string) {
  candidates.delete(owner);
  if (requested === owner) setRequested(null);
  if (candidates.size === 0) {
    // A pending press keeps listening for the viewer's own scroll, which ends it.
    if (requested === null) window.removeEventListener('scroll', onViewportChange);
    window.removeEventListener('resize', onViewportChange);
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
  }
  elect();
}

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

function onHandGesture(event: Event) {
  if (event instanceof KeyboardEvent && !SCROLL_KEYS.has(event.key)) return;
  scrollingByHand = true;
}

function setRequested(owner: string | null) {
  const listening = requested !== null;
  requested = owner;
  scrollingByHand = false;
  if (owner !== null && !listening) {
    window.addEventListener('wheel', onHandGesture, { passive: true });
    window.addEventListener('touchmove', onHandGesture, { passive: true });
    window.addEventListener('keydown', onHandGesture);
    window.addEventListener('scroll', onViewportChange, { passive: true });
  } else if (owner === null && listening) {
    window.removeEventListener('wheel', onHandGesture);
    window.removeEventListener('touchmove', onHandGesture);
    window.removeEventListener('keydown', onHandGesture);
    if (candidates.size === 0) window.removeEventListener('scroll', onViewportChange);
  }
}

function clearRequest(owner: string) {
  if (requested !== owner) return;
  setRequested(null);
  elect();
}

/**
 * A press on a feed card: make it the one playing, now if it is a candidate, else as soon as it
 * becomes one (see the rule above). Call it in the press, with `reclaim` when the card is yielding
 * to a debate tapped elsewhere, so the card plays from this one click.
 */
export function requestFeedPlayback(owner: string) {
  setRequested(owner);
  elect();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getPlaying = () => playing;
const getServerPlaying = () => null;

/**
 * Whether this feed card is the one playing. `candidate`: it would play if it were the only card,
 * that is, it is in view enough and nothing else holds playback. `onScreen`: any of it is showing;
 * a press on it is forgotten once it is not. A card that stops being a
 * candidate, or unmounts, hands playback to the next nearest at once.
 */
export function useFeedPlayingCard(
  owner: string,
  element: HTMLElement | null,
  candidate: boolean,
  onScreen = true
): boolean {
  React.useEffect(() => {
    if (!candidate || !element) return;
    register(owner, element);
    return () => unregister(owner);
  }, [candidate, element, owner]);
  // A press is given up once its card leaves the screen, and with the card.
  React.useEffect(() => {
    if (!onScreen) clearRequest(owner);
  }, [onScreen, owner]);
  React.useEffect(() => () => clearRequest(owner), [owner]);
  const current = React.useSyncExternalStore(subscribe, getPlaying, getServerPlaying);
  return candidate && current === owner;
}
