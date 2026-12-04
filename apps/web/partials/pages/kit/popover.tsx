/**
 * The kit's one popover: Radix, portaled into the page root, collision-aware. Hover or focus opens it,
 * leaving closes it after a short grace, Escape closes it, and a tap toggles it instead of following
 * the link. Citations and entity/space hover cards both use it.
 */
import * as Popover from '@radix-ui/react-popover';

import { type ReactElement, type ReactNode, useEffect, useId, useRef, useState } from 'react';

import { usePage } from './context';

// Long enough to cross the gap onto the popover, as on relation chips.
const CLOSE_GRACE_MS = 150;

const quiet = new WeakSet<EventTarget>();
/** Move focus to an anchor (e.g. from a reference's back link) without opening its popover. */
export function focusWithoutPopover(el: HTMLElement) {
  quiet.add(el);
  try {
    el.focus({ preventScroll: true });
  } finally {
    quiet.delete(el);
  }
}

export function KitPopover({
  children,
  content,
  className,
  side = 'top',
}: {
  /** The anchor: one element that takes a ref and event handlers (a link or a focusable span). */
  children: ReactElement;
  content: () => ReactNode;
  className: string;
  side?: 'top' | 'bottom';
}) {
  const { root } = usePage();
  const [open, setOpen] = useState(false);
  // Typed as Anchor's div; it holds whatever element the child is.
  const anchor = useRef<HTMLDivElement>(null);
  const touch = useRef(false);
  const openAtTouch = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const popId = useId();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = () => {
    window.clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), CLOSE_GRACE_MS);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Anchor
        asChild
        ref={anchor}
        aria-controls={open ? popId : undefined}
        aria-expanded={open}
        onPointerDown={(e: React.PointerEvent) => {
          touch.current = e.pointerType !== 'mouse';
          openAtTouch.current = open;
        }}
        onPointerEnter={(e: React.PointerEvent) => e.pointerType === 'mouse' && show()}
        onPointerLeave={(e: React.PointerEvent) => e.pointerType === 'mouse' && hide()}
        onFocus={(e: React.FocusEvent) => !quiet.has(e.currentTarget) && show()}
        onBlur={hide}
        onKeyDown={(e: React.KeyboardEvent) => e.key === 'Escape' && setOpen(false)}
        onClick={(e: React.MouseEvent) => {
          // a tap toggles the popover (focus may already have opened it); a click or Enter follows the link
          if (!touch.current) return;
          touch.current = false;
          e.preventDefault();
          window.clearTimeout(timer.current);
          setOpen(!openAtTouch.current);
        }}
      >
        {children}
      </Popover.Anchor>
      {open && (
        <Popover.Portal container={root ?? undefined}>
          <Popover.Content
            id={popId}
            className={className}
            side={side}
            sideOffset={6}
            collisionPadding={12}
            onOpenAutoFocus={e => e.preventDefault()}
            onCloseAutoFocus={e => e.preventDefault()}
            onPointerDownOutside={e => {
              if (anchor.current?.contains(e.target as Node)) e.preventDefault();
            }}
            onPointerEnter={show}
            onPointerLeave={e => e.pointerType === 'mouse' && hide()}
            onFocus={show}
            onBlur={hide}
          >
            {content()}
          </Popover.Content>
        </Popover.Portal>
      )}
    </Popover.Root>
  );
}
