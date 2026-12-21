'use client';

import * as React from 'react';

import { useRouter } from 'next/navigation';

import { useActionContext } from '~/core/action-context-provider';
import { capture } from '~/core/analytics';
import { claimPageHref } from '~/core/claims/page/claim-page-href';
import { writeReturnMarker } from '~/core/claims/page/claim-page-return';

import { PrefetchLink as Link } from '~/design-system/prefetch-link';

/**
 * Where an Explore card's claim title leads under `exploreRedesign` (GEO-3963 C1): the claim page,
 * leading with the card's debate. `debateId` is null on a claim card, whose page picks its own.
 * `startSec` is asked at the click: the second the card's debate had reached when it is playing,
 * else null, so the page opens that debate where the reader was and keeps playing it.
 */
export type ExploreClaimPageTarget = {
  claimId: string;
  spaceId: string;
  debateId: string | null;
  /** The card's own entity, which Explore scrolls back to when the reader returns. */
  sourceEntityId: string;
  startSec?: () => number | null;
};

/**
 * The second a card's link carries to the claim page: where its debate is, in whole seconds on the
 * clock the page's player seeks on, only while it is playing. A paused or never-started card opens
 * the page as it would cold.
 */
export function claimPageStartSecond(playing: boolean, positionMs: number | null | undefined): number | null {
  if (!playing || positionMs == null || !Number.isFinite(positionMs) || positionMs < 0) return null;
  return Math.floor(positionMs / 1000);
}

type Props = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick' | 'children'> & {
  claimPage: ExploreClaimPageTarget;
  children: React.ReactNode;
};

/**
 * The claim title as a link to the claim page (GEO-3974), for the redesigned Explore cards.
 *
 * A real anchor whose `href` is the plain claim page, so cmd/ctrl/shift/middle click, "copy link"
 * and the status-bar preview all get a page that stands alone. An unmodified left click writes the
 * return marker "← Explorer" reads (`claim-page-return.ts`) and navigates itself, adding the marker's
 * nonce and, when the card is playing, its second — neither belongs in a link that leaves this tab.
 */
export function ExploreClaimPageLink({ claimPage, children, ...anchorProps }: Props) {
  const router = useRouter();
  const snapshot = useActionContext('explore_feed_card', 'entity', claimPage.claimId);
  const { claimId, spaceId, debateId, sourceEntityId, startSec } = claimPage;

  // The same open event `ExploreCardEntityLink` records (GEO-3144), on every click that opens it.
  const recordOpen = React.useCallback(() => {
    try {
      capture('element_clicked', { ...snapshot(), source: 'explore_feed_card', element_action: 'open' });
    } catch {
      /* Optional telemetry. */
    }
  }, [snapshot]);

  const onClick = React.useCallback(
    (event: React.MouseEvent<HTMLAnchorElement>) => {
      recordOpen();
      const nonce = writeReturnMarker(event, {
        source: 'explore',
        returnHref: `${window.location.pathname}${window.location.search}`,
        entityId: sourceEntityId,
      });
      // A click the browser handles itself, or storage that refused the marker: the anchor's own href.
      if (!nonce) return;
      event.preventDefault();
      event.stopPropagation();
      router.push(claimPageHref({ spaceId, claimId, debateId, startSec: startSec?.() ?? null, nonce }));
    },
    [claimId, debateId, recordOpen, router, sourceEntityId, spaceId, startSec]
  );

  return (
    <Link
      {...anchorProps}
      href={claimPageHref({ spaceId, claimId, debateId })}
      entityId={claimId}
      spaceId={spaceId}
      onClick={onClick}
      onAuxClick={recordOpen}
    >
      {children}
    </Link>
  );
}
