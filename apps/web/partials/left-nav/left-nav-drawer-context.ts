'use client';

import * as React from 'react';

/**
 * GEO-3966. Lets a page's own head open the phone drawer. On /explore the feed head replaces the
 * navbar, so its ☰ is the drawer's trigger: it takes `triggerRef`, which the drawer returns focus to
 * on close. Null outside the `exploreRedesign` chrome.
 */
export type LeftNavDrawerControl = {
  open: boolean;
  setOpen: (open: boolean) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
};

export const LeftNavDrawerContext = React.createContext<LeftNavDrawerControl | null>(null);

export function useLeftNavDrawer(): LeftNavDrawerControl | null {
  return React.useContext(LeftNavDrawerContext);
}
