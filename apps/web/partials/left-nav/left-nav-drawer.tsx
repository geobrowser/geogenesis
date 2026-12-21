'use client';

import * as Dialog from '@radix-ui/react-dialog';

import * as React from 'react';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { flushSync } from 'react-dom';

import { useDebatesHub } from '~/core/debates/matchmaking/use-debates-hub';
import { usePrivy } from '~/core/wallet/auth-hooks';

import { ElevatedPopoverPortalContext } from '~/design-system/use-elevated-popover-portal';

import { LeftNav, LeftNavLoginPill } from './left-nav';

const CreateEntityDropdown = dynamic(
  () => import('~/partials/create-entity/create-entity-dropdown').then(m => ({ default: m.CreateEntityDropdown })),
  { ssr: false }
);

/** Matches the `mobile:` custom variant in styles.css. */
const MOBILE_BREAKPOINT_QUERY = '(max-width: 639px)';

interface Props {
  open: boolean;
  fallbackFocusRef: React.RefObject<HTMLElement | null>;
  fullscreenFocusTarget: HTMLElement | null;
  onOpenChange: (open: boolean) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  onSearch: () => void;
}

function isVisible(element: HTMLElement | null): element is HTMLElement {
  if (!element?.isConnected) return false;

  const style = window.getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

/**
 * The phone drawer with `exploreRedesign` on (GEO-3965): `MobileBrowseDrawer`'s behavior around the
 * new `LeftNav`. Search and Debate open things of their own (the search dialog, the debates hub), so
 * they hand off: the drawer closes first and they open on the next tick, never stacked under a modal
 * that holds focus and pointer events (memory: dialogs-from-lobby-popups-hand-off).
 */
export function LeftNavDrawer({
  open,
  fallbackFocusRef,
  fullscreenFocusTarget,
  onOpenChange,
  triggerRef,
  onSearch,
}: Props) {
  const pathname = usePathname();
  const previousPathnameRef = React.useRef(pathname);
  const hub = useDebatesHub();
  const { authenticated } = usePrivy();
  // Set while handing off, so closing does not pull focus back to ☰ under the dialog that opens.
  const handingOffRef = React.useRef(false);

  React.useEffect(() => {
    if (previousPathnameRef.current === pathname) return;

    previousPathnameRef.current = pathname;
    if (open) onOpenChange(false);
  }, [onOpenChange, open, pathname]);

  React.useEffect(() => {
    if (!open || typeof window.matchMedia !== 'function') return;

    const breakpoint = window.matchMedia(MOBILE_BREAKPOINT_QUERY);
    if (!breakpoint.matches) {
      onOpenChange(false);
      return;
    }

    const closeAboveMobile = (event: MediaQueryListEvent) => {
      if (!event.matches) onOpenChange(false);
    };

    breakpoint.addEventListener('change', closeAboveMobile);
    return () => breakpoint.removeEventListener('change', closeAboveMobile);
  }, [open, onOpenChange]);

  const handOff = React.useCallback(
    (action: () => void) => {
      handingOffRef.current = true;
      flushSync(() => onOpenChange(false));
      window.setTimeout(() => {
        handingOffRef.current = false;
        action();
      }, 0);
    },
    [onOpenChange]
  );

  // Menus opened from the drawer (More, the create menu) portal into it rather than into <body>.
  // The modal dialog locks scrolling to its own content, so a menu portaled outside could not be
  // swiped, and More, capped to the room under it, could never scroll down to its Links.
  const [popoverContainer, setPopoverContainer] = React.useState<HTMLDivElement | null>(null);

  const closeAfterNavigation = (event: React.MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest('a')) {
      onOpenChange(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-100 hidden bg-text/30 mobile:block" />
        <Dialog.Content
          ref={setPopoverContainer}
          id="mobile-browse-drawer"
          onClickCapture={closeAfterNavigation}
          onCloseAutoFocus={event => {
            event.preventDefault();
            if (handingOffRef.current) return;
            const focusTarget = [triggerRef.current, fallbackFocusRef.current, fullscreenFocusTarget].find(isVisible);
            focusTarget?.focus();
          }}
          className="fixed inset-y-0 left-0 z-101 hidden w-[min(220px,80vw)] shadow-[4px_0_24px_rgba(32,32,32,0.12)] focus:outline-hidden mobile:flex"
        >
          <Dialog.Title className="sr-only">Browse Geo</Dialog.Title>
          <Dialog.Description className="sr-only">Navigate Geo destinations, apps, and spaces.</Dialog.Description>
          <ElevatedPopoverPortalContext.Provider value={popoverContainer}>
            <LeftNav
              presentation="mobile"
              onClose={() => onOpenChange(false)}
              onSearch={() => handOff(onSearch)}
              onDebate={() => handOff(() => hub.open())}
              footer={
                authenticated ? (
                  <div className="flex justify-start">
                    <CreateEntityDropdown />
                  </div>
                ) : (
                  <LeftNavLoginPill handOff={handOff} />
                )
              }
            />
          </ElevatedPopoverPortalContext.Provider>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
