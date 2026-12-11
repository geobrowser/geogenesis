'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Whether the app has hydrated, app-wide. Unlike `useHydrated`, a component mounted by a client
 * navigation reads true on its first render.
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
