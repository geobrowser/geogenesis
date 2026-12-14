'use client';

import * as React from 'react';

import { APP_NAVBAR_HEIGHT } from '~/partials/entity-page/entity-sticky-header-host';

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
 * A candidate's video must also be showing under the navbar: 60% to start, 40% to keep playing (the
 * card's own thresholds, on its video rather than the whole card). So a debate whose video has
 * scrolled away while a claim card holds the middle stops, though its footer is still in view.
 */
const HANDOVER_PX = 24;
const PLAY_RATIO = 0.6;
const KEEP_RATIO = 0.4;

const candidates = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();
let playing: string | null = null;
let frame = 0;

function distanceFromMiddle(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  // The middle of what the navbar leaves showing.
  const middle = (APP_NAVBAR_HEIGHT + window.innerHeight) / 2;
  return Math.abs(rect.top + rect.height / 2 - middle);
}

/** How much of the card's video shows under the navbar, of as much as could. 1 where unmeasured. */
function videoShowing(element: HTMLElement) {
  const box = element.querySelector<HTMLElement>('[data-debate-card-media]') ?? element;
  const rect = box.getBoundingClientRect();
  if (rect.height <= 0) return 1;
  const shown = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, APP_NAVBAR_HEIGHT);
  return Math.max(0, shown) / Math.min(rect.height, window.innerHeight - APP_NAVBAR_HEIGHT);
}

function elect() {
  frame = 0;
  let next: string | null = null;
  let nearest = Infinity;
  let current: HTMLElement | undefined;
  for (const [owner, element] of candidates) {
    if (videoShowing(element) < (owner === playing ? KEEP_RATIO : PLAY_RATIO)) continue;
    if (owner === playing) current = element;
    const distance = distanceFromMiddle(element);
    if (distance < nearest) {
      next = owner;
      nearest = distance;
    }
  }
  if (current && next !== playing && distanceFromMiddle(current) - nearest <= HANDOVER_PX) next = playing;
  if (next === playing) return;
  playing = next;
  for (const listener of listeners) listener();
}

function onViewportChange() {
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
  if (candidates.size === 0) {
    window.removeEventListener('scroll', onViewportChange);
    window.removeEventListener('resize', onViewportChange);
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
  }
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
 * that is, it is in view enough and nothing else holds playback. A card that stops being a
 * candidate, or unmounts, hands playback to the next nearest at once.
 */
export function useFeedPlayingCard(owner: string, element: HTMLElement | null, candidate: boolean): boolean {
  React.useEffect(() => {
    if (!candidate || !element) return;
    register(owner, element);
    return () => unregister(owner);
  }, [candidate, element, owner]);
  const current = React.useSyncExternalStore(subscribe, getPlaying, getServerPlaying);
  return candidate && current === owner;
}
