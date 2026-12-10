'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Whether the app has hydrated, app-wide: false while hydrating (the server's value), true from then
 * on. Unlike `useHydrated`, which is false on every mount, a component mounted by a client navigation
 * reads true on its first render, so it draws its client-only state without a frame of the default.
 */
let appHydrated = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppHydrated(): boolean {
  const hydrated = useSyncExternalStore(
    subscribe,
    () => appHydrated,
    () => false
  );
  useEffect(() => {
    if (appHydrated) return;
    appHydrated = true;
    for (const listener of listeners) listener();
  }, []);
  return hydrated;
}

export function resetAppHydratedForTests() {
  appHydrated = false;
}
