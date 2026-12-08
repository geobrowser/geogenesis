'use client';

import * as React from 'react';

export const APP_HEAD_HEIGHT_VAR = '--app-head-height';
const HEAD_SELECTOR = '[data-app-head]';

/**
 * Keeps `--app-head-height` on `<html>` equal to the height of whichever head is on screen: the
 * navbar, or (from GEO-3966) Explore's feed head. One writer, run once in AppChrome; a head only
 * carries `data-app-head`. Two heads each writing the variable from their own effects would race on
 * a navigation between them: the outgoing head's cleanup can run after the incoming head's write and
 * erase it. Here there is nothing to erase: the observer follows the attribute to the new element.
 *
 * Before this runs (and on the server) the stylesheet's default applies, the navbar's 44px.
 */
export function useAppHeadHeight(enabled: boolean) {
  React.useEffect(() => {
    if (!enabled || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return;

    const root = document.documentElement;
    let observed: Element | null = null;
    let frame = 0;

    const publish = () => {
      if (!observed) return;
      root.style.setProperty(APP_HEAD_HEIGHT_VAR, `${observed.getBoundingClientRect().height}px`);
    };
    const resize = new ResizeObserver(publish);

    const follow = () => {
      frame = 0;
      // The last head in document order: a page's own head renders after the app navbar.
      const heads = document.querySelectorAll(HEAD_SELECTOR);
      const head = heads.length > 0 ? heads[heads.length - 1] : null;
      if (head === observed) return;
      if (observed) resize.unobserve(observed);
      observed = head;
      if (head) {
        resize.observe(head);
        publish();
      } else {
        root.style.removeProperty(APP_HEAD_HEIGHT_VAR);
      }
    };

    // Coalesced to a frame: a feed mutates the DOM constantly, and only a head arriving or leaving
    // matters here.
    const schedule = () => {
      if (frame === 0) frame = window.requestAnimationFrame(follow);
    };
    const mutations = new MutationObserver(schedule);
    mutations.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-app-head'],
    });
    follow();

    return () => {
      if (frame !== 0) window.cancelAnimationFrame(frame);
      mutations.disconnect();
      resize.disconnect();
      root.style.removeProperty(APP_HEAD_HEIGHT_VAR);
    };
  }, [enabled]);
}
