'use client';

import * as React from 'react';

import { usePathname } from 'next/navigation';

import { isLensWindowPath, lensPublishEnabled } from './config';

/** Whether this page is the Geo Lens publish window. Off when the env gate is, so the 404 keeps its chrome. */
export function useLensWindowActive(): boolean {
  return isLensWindowPath(usePathname()) && lensPublishEnabled();
}

/**
 * App-wide parts that must not run in the publish window: they navigate (a debate coordinator can
 * route a signed-in reader into a room) or draw over it, and the draft would be lost.
 */
export function NotOnLensWindow({ children }: { children: React.ReactNode }) {
  return useLensWindowActive() ? null : <>{children}</>;
}
