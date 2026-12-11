'use client';

import * as React from 'react';

/**
 * Whether the page's first Explore card still has painted; what waits on it keeps off the lead
 * stills' connection. A fallback timer releases it where no still loads.
 */
let firstMediaPainted = false;
const firstMediaListeners = new Set<() => void>();
const FIRST_MEDIA_FALLBACK_MS = 3_000;
let firstMediaTimer: ReturnType<typeof setTimeout> | null = null;

export function markFirstMediaPainted() {
  if (firstMediaPainted) return;
  firstMediaPainted = true;
  if (firstMediaTimer) clearTimeout(firstMediaTimer);
  for (const listener of firstMediaListeners) listener();
}

function subscribeFirstMedia(listener: () => void) {
  firstMediaListeners.add(listener);
  firstMediaTimer ??= setTimeout(markFirstMediaPainted, FIRST_MEDIA_FALLBACK_MS);
  return () => firstMediaListeners.delete(listener);
}

export function useFirstMediaPainted() {
  return React.useSyncExternalStore(
    subscribeFirstMedia,
    () => firstMediaPainted,
    () => false
  );
}

export function setFirstMediaPaintedForTests(painted: boolean) {
  firstMediaPainted = painted;
  if (firstMediaTimer) clearTimeout(firstMediaTimer);
  firstMediaTimer = null;
  for (const listener of firstMediaListeners) listener();
}
