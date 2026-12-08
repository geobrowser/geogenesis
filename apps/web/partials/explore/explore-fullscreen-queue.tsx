'use client';

import * as React from 'react';

import { useRouter } from 'next/navigation';

import {
  type FullscreenQueueEntry,
  type FullscreenQueueFeed,
  queueFrom,
  withFullscreenQueue,
  writeFullscreenQueue,
} from '~/core/debates/browse/fullscreen-queue';
import { isModifiedClick } from '~/core/utils/is-modified-click';

/**
 * GEO-3973. What Explore's feed hands full screen when a debate card opens it: the debates on the
 * page in the order the reader sees them, and how to ask for the page after them. Read at the click,
 * so it is the rows displayed then; later pages only ever append (A/C contract item 2).
 */
export type ExploreFullscreenQueueSnapshot = {
  entries: FullscreenQueueEntry[];
  feed: FullscreenQueueFeed | null;
  returnHref: string;
};

const ExploreFullscreenQueueContext = React.createContext<(() => ExploreFullscreenQueueSnapshot) | null>(null);

/** Mounted by Explore's feed with `exploreRedesign` on; nothing else provides it. */
export const ExploreFullscreenQueueProvider = ExploreFullscreenQueueContext.Provider;

/**
 * The full-screen link's click on an Explore debate card: records the queue and opens full screen
 * on it. Undefined off Explore, and every click it does not take (modified, not the main button,
 * storage refused, a debate the feed does not show) stays the plain link: a cold full screen.
 */
export function useExploreFullscreenOpen(
  href: string,
  debateId: string
): React.MouseEventHandler<HTMLAnchorElement> | undefined {
  const snapshot = React.useContext(ExploreFullscreenQueueContext);
  const router = useRouter();
  return React.useMemo(() => {
    if (!snapshot) return undefined;
    return (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || isModifiedClick(event)) return;
      const { entries, feed, returnHref } = snapshot();
      if (!queueFrom(entries, debateId)) return;
      const nonce = writeFullscreenQueue({ source: 'explore', returnHref, feed, entries });
      if (!nonce) return;
      event.preventDefault();
      router.push(withFullscreenQueue(href, nonce));
    };
  }, [snapshot, router, href, debateId]);
}
