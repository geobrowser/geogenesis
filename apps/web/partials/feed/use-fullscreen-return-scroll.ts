'use client';

import * as React from 'react';

import { FULLSCREEN_OPEN_LABEL, takeFullscreenReturn } from '~/core/debates/browse/fullscreen-queue';
import { normId } from '~/core/utils/norm-id';

/**
 * GEO-3973. Coming back to Explore from full screen, bring the card of the debate last watched there
 * into view. Explore restores its own pages and scroll on Back, which is the card the reader opened;
 * after stepping through a few debates that card is well above the one they left on.
 *
 * Read once as the feed mounts. A debate on a page the feed has not loaded (full screen paged past
 * it) leaves the scroll where Explore put it.
 */
export function useFullscreenReturnScroll(enabled: boolean, items: readonly { entityId: string }[]) {
  const checked = React.useRef(false);

  React.useEffect(() => {
    // Once the feed has rows: the first ones it shows on return are the cached pages Back restores.
    if (!enabled || checked.current || items.length === 0) return;
    checked.current = true;
    const target = takeFullscreenReturn('explore');
    const id = target ? normId(target) : null;
    if (id == null || !items.some(item => normId(item.entityId) === id)) return;
    // After the browser's own scroll restoration for this entry, which runs as the page paints.
    window.requestAnimationFrame(() => {
      const anchor = document.querySelector(`[data-feed-anchor="${id}"]`);
      anchor?.scrollIntoView({ block: 'start', behavior: 'instant' });
      // Focus goes back where the viewer came from, as a dialog's does when it closes: that card's
      // full-screen control. A card past the first few is still a placeholder here and draws it once
      // it comes near the viewport, so wait for it a little, unless the reader moves first.
      if (anchor) focusFullscreenControlWhenDrawn(anchor);
    });
  }, [enabled, items]);
}

const RETURN_FOCUS_WAIT_MS = 3000;

function findFullscreenControl(anchor: Element): HTMLElement | null {
  const card = anchor.nextElementSibling;
  const control = `a[aria-label="${FULLSCREEN_OPEN_LABEL}"]`;
  const link = card?.matches(control) ? card : card?.querySelector(control);
  return link instanceof HTMLElement ? link : null;
}

function focusFullscreenControlWhenDrawn(anchor: Element) {
  const now = findFullscreenControl(anchor);
  if (now) {
    now.focus({ preventScroll: true });
    return;
  }
  const list = anchor.parentElement;
  if (!list) return;
  const stop = () => {
    observer.disconnect();
    window.clearTimeout(timer);
    window.removeEventListener('pointerdown', stop, true);
    window.removeEventListener('keydown', stop, true);
  };
  const observer = new MutationObserver(() => {
    const link = findFullscreenControl(anchor);
    if (!link) return;
    stop();
    link.focus({ preventScroll: true });
  });
  observer.observe(list, { childList: true, subtree: true });
  const timer = window.setTimeout(stop, RETURN_FOCUS_WAIT_MS);
  window.addEventListener('pointerdown', stop, true);
  window.addEventListener('keydown', stop, true);
}
