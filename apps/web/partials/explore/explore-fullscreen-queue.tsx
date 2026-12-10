'use client';

import * as React from 'react';

import { useRouter } from 'next/navigation';

import {
  type FullscreenQueueEntry,
  type FullscreenQueueFeed,
  type FullscreenQueueSource,
  queueEntriesForClick,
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
  source: FullscreenQueueSource;
  snapshot: () => ExploreFullscreenQueueSnapshot;
  push: (href: string) => void;
};

const ExploreFullscreenQueueContext = React.createContext<ExploreFullscreenQueueValue | null>(null);

/**
 * Wraps every `EntityFeed`, and is live only on Explore with `exploreRedesign` on (`enabled`). Always
 * mounted, so the flag settling after hydration never changes the feed's tree and remounts its cards.
 * The router is read only while live, so the cards, which render on many surfaces, never need one
 * off Explore.
 *
 * A claim page wraps its lead debate in one too (`source="claim"`), with the page's own debates as the
 * queue and the page as `returnHref`, so its full screen is the same viewer, closing back to it.
 */
export function ExploreFullscreenQueueProvider({
  enabled,
  source = 'explore',
  snapshot,
  children,
}: {
  enabled: boolean;
  source?: FullscreenQueueSource;
  snapshot: () => ExploreFullscreenQueueSnapshot;
  children: React.ReactNode;
}) {
  const push = React.useRef<((href: string) => void) | null>(null);
  const value = React.useMemo(
    () => (enabled ? { source, snapshot, push: (href: string) => push.current?.(href) } : null),
    [enabled, source, snapshot]
  );
  return (
    <ExploreFullscreenQueueContext.Provider value={value}>
      {enabled ? <RouterPush target={push} /> : null}
      {children}
    </ExploreFullscreenQueueContext.Provider>
  );
}

function RouterPush({ target }: { target: React.RefObject<((href: string) => void) | null> }) {
  const router = useRouter();
  React.useEffect(() => {
    target.current = href => router.push(href);
    return () => {
      target.current = null;
    };
  }, [router, target]);
  return null;
}

/**
 * The full-screen link's click on an Explore debate card: records the queue and opens full screen
 * on it. Undefined off Explore, and every click it does not take (modified, not the main button,
 * storage refused, a debate the feed does not show) stays the plain link: a cold full screen.
 */
export function useExploreFullscreenOpen(
  href: string,
  debateId: string,
  spaceId: string
): React.MouseEventHandler<HTMLAnchorElement> | undefined {
  const queue = React.useContext(ExploreFullscreenQueueContext);
  return React.useMemo(() => {
    if (!queue) return undefined;
    return (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || isModifiedClick(event)) return;
      const snapshot = queue.snapshot();
      const entries = queueEntriesForClick(snapshot.entries, debateId, spaceId);
      if (!entries) return;
      const { feed, returnHref } = snapshot;
      const nonce = writeFullscreenQueue({ source: queue.source, returnHref, feed, entries });
      if (!nonce) return;
      event.preventDefault();
      queue.push(withFullscreenQueue(href, nonce));
    };
  }, [queue, href, debateId, spaceId]);
}
