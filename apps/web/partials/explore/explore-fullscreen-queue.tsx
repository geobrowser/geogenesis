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

type ExploreFullscreenQueueValue = {
  snapshot: () => ExploreFullscreenQueueSnapshot;
  push: (href: string) => void;
};

const ExploreFullscreenQueueContext = React.createContext<ExploreFullscreenQueueValue | null>(null);

/**
 * Mounted by Explore's feed with `exploreRedesign` on; nothing else provides it. It holds the router
 * so the cards, which render on many surfaces, never need one unless they are on Explore.
 */
export function ExploreFullscreenQueueProvider({
  snapshot,
  children,
}: {
  snapshot: () => ExploreFullscreenQueueSnapshot;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const value = React.useMemo(() => ({ snapshot, push: (href: string) => router.push(href) }), [snapshot, router]);
  return <ExploreFullscreenQueueContext.Provider value={value}>{children}</ExploreFullscreenQueueContext.Provider>;
}

/**
 * The full-screen link's click on an Explore debate card: records the queue and opens full screen
 * on it. Undefined off Explore, and every click it does not take (modified, not the main button,
 * storage refused, a debate the feed does not show) stays the plain link: a cold full screen.
 */
export function useExploreFullscreenOpen(
  href: string,
  debateId: string
): React.MouseEventHandler<HTMLAnchorElement> | undefined {
  const queue = React.useContext(ExploreFullscreenQueueContext);
  return React.useMemo(() => {
    if (!queue) return undefined;
    return (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || isModifiedClick(event)) return;
      const { entries, feed, returnHref } = queue.snapshot();
      if (!queueFrom(entries, debateId)) return;
      const nonce = writeFullscreenQueue({ source: 'explore', returnHref, feed, entries });
      if (!nonce) return;
      event.preventDefault();
      queue.push(withFullscreenQueue(href, nonce));
    };
  }, [queue, href, debateId]);
}
