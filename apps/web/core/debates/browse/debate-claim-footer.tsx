'use client';

import * as React from 'react';

import type { Debate } from '~/core/debates/api';
import { PositionRow } from '~/core/debates/matchmaking/matchmaking-claim-card';
import { CLAIM_RESPONSE_KIND } from '~/core/responses/entity-response';
import { useQueryEntities } from '~/core/sync/use-store';
import { normId } from '~/core/utils/norm-id';

import { DebateClaimControls } from './debate-claim-controls';
import { useDebateClaimResponse } from './use-debate-claim-response';

/**
 * The lower half of a debate card: where the debate is, what it argues, and the reader's side on it
 * (GEO-3454).
 *
 * The full-screen feed and the explore card both put this directly under the player, inside one
 * frame with it, so the claim and the video read as one thing. The two differ only in their meta
 * row, their title link and the actions they carry, which the hosts pass in.
 *
 * Agree and Disagree publish the viewer's position on the debate's *claim* — the same response the
 * claim page, the claims panel and the end card record, through the same hook, so a side taken here
 * shows on all of them. They replace the up/down vote the debate used to carry. The comments and
 * share in `actions` stay the debate's.
 */
export function DebateClaimFooter({
  claim,
  enabled,
  meta,
  title,
  actions,
  wideActions = false,
  look = 'default',
  className,
}: {
  /** The claim being debated, or null while the host has not resolved its debate. */
  claim: Debate['claim'] | null;
  /**
   * Whether this card should read the claim's responses yet. Latched: once a card has asked, it
   * keeps its numbers while it is mounted, for the reason `useDebateEndCard` gives.
   */
  enabled: boolean;
  meta: React.ReactNode;
  title: React.ReactNode;
  /** The debate's own controls, drawn at the end of the Agree/Disagree row. */
  actions: React.ReactNode;
  /** `actions` carries a third control beside comments and share; see `PositionRow`'s `endSlotWraps`. */
  wideActions?: boolean;
  /**
   * `'app'` is the debates app's card (GEO-3833): Geo's meta row (space, Join, full screen) under the
   * video, then the claim at the app's size, the vote row, the results once the viewer has voted and
   * the "Not counted yet" note. The app has no meta row; Preston placed it above the claim. The host
   * gives the padding.
   *
   * `'explore'` is the Explore redesign's card (GEO-3963): the claim one card-padding under the media,
   * then the split Agree/Disagree pill with the card's actions on the same line, then the results band
   * that slides open after a vote, with "Not counted yet" inside it. `meta` is drawn above the claim if
   * the host passes one. The host gives the padding, through `ExploreCardShell`.
   */
  look?: 'default' | 'app' | 'explore';
  /** On the footer's root. */
  className?: string;
}) {
  if (look === 'explore') {
    return (
      <div className={className}>
        {meta != null ? <div className="mt-4">{meta}</div> : null}
        <div className={`mt-[var(--card-pad,20px)] ${EXPLORE_TITLE_CLASS_NAME}`}>{title}</div>
        <div className="mt-6 md:mt-5">
          {claim ? (
            <ClaimPositions
              key={`${claim.space_id}:${claim.claim_entity_id}`}
              claim={claim}
              enabled={enabled}
              actions={actions}
              wideActions={wideActions}
              look="explore"
            />
          ) : (
            <PositionRow
              positions={[]}
              responseKind={CLAIM_RESPONSE_KIND}
              viewerPosition={null}
              onRespond={IGNORE_RESPONSE}
              disabled
              showParticipants={false}
              endSlot={actions}
              look="explore"
            />
          )}
        </div>
      </div>
    );
  }

  if (look === 'app') {
    return (
      <div className={className ? `${APP_FONT_CLASS_NAME} ${className}` : APP_FONT_CLASS_NAME}>
        {meta != null ? <div className="mt-4">{meta}</div> : null}
        {/* Without the meta row the claim takes the app's own 24px under the video. */}
        <div className={`${meta != null ? 'mt-5' : 'mt-6'} ${APP_TITLE_CLASS_NAME}`}>{title}</div>
        {claim ? (
          <ClaimPositions
            key={`${claim.space_id}:${claim.claim_entity_id}`}
            claim={claim}
            enabled={enabled}
            actions={actions}
            wideActions={wideActions}
            look="app"
          />
        ) : (
          <PositionRow
            positions={[]}
            responseKind={CLAIM_RESPONSE_KIND}
            viewerPosition={null}
            onRespond={IGNORE_RESPONSE}
            disabled
            showParticipants={false}
            endSlot={actions}
            look="app"
          />
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-col gap-1.5 px-3 pt-3">
        {meta}
        {title}
      </div>
      {claim ? (
        <ClaimPositions
          key={`${claim.space_id}:${claim.claim_entity_id}`}
          claim={claim}
          enabled={enabled}
          actions={actions}
          wideActions={wideActions}
        />
      ) : (
        // Held at its finished size while the debate resolves, so the card does not grow under the
        // reader when it lands, and drawn in the disabled state the live pills open in until their
        // reads answer — so the row doesn't look pressable, then dim, then come back.
        <div className="p-3">
          <PositionRow
            positions={[]}
            responseKind={CLAIM_RESPONSE_KIND}
            viewerPosition={null}
            onRespond={IGNORE_RESPONSE}
            disabled
            showParticipants={false}
            endSlot={actions}
            endSlotWraps={wideActions ? 'wide' : 'compact'}
          />
        </div>
      )}
    </div>
  );
}

const IGNORE_RESPONSE = () => {};

/**
 * The debates app's claim (`LiveMomentCard.tsx`): 23/27 medium at -0.65px, 20px below. 20px above
 * rather than the app's 24 where Geo's meta row sits between it and the video, and the app's 24
 * where a host leaves the row out (the debate's own page). Set from here, over
 * whichever heading the host passes, so the explore card's and the full screen's titles — two components with their own links and clamps — take the same metrics. The
 * hosts' classes carry `!`, and these out-rank them by specificity.
 */
const APP_TITLE_CLASS_NAME =
  "mb-5 [&_h2]:[font-family:'Helvetica_Neue',Arial,sans-serif]! [&_h2]:text-[23px]! [&_h2]:leading-[27px]! [&_h2]:font-medium! [&_h2]:tracking-[-0.65px]! [&_h2]:text-[#151515]!";

/**
 * The debates app on the web has no font of its own: its text is React Native Web's system stack, and
 * its claim title is Helvetica Neue (`claimTitleLayout.web.ts`). The app look takes the same, over
 * Geo's Calibre, so the meta row, the vote pills and the results read as they do there.
 */
export const APP_FONT_CLASS_NAME =
  "[font-family:-apple-system,BlinkMacSystemFont,'Segoe_UI',Roboto,Helvetica,Arial,sans-serif]";

/**
 * The prototype's debate-card claim (`.moment-card > .claim`): 23/25 at 550, -0.75px; 19/23 at -0.68px
 * on phones. Over whichever heading the host passes (`h2`, or the claim page's `h1`), as the app look
 * does.
 */
const EXPLORE_TITLE_CLASS_NAME =
  '[&_:is(h1,h2)]:text-[23px]! [&_:is(h1,h2)]:leading-[25px]! [&_:is(h1,h2)]:font-[550]! [&_:is(h1,h2)]:tracking-[-0.75px]! [&_:is(h1,h2)]:text-[#151515]! md:[&_:is(h1,h2)]:text-[19px]! md:[&_:is(h1,h2)]:leading-[23px]! md:[&_:is(h1,h2)]:tracking-[-0.68px]!';

function ClaimPositions({
  claim,
  enabled,
  actions,
  wideActions,
  look = 'default',
}: {
  claim: Debate['claim'];
  enabled: boolean;
  actions: React.ReactNode;
  wideActions: boolean;
  look?: 'default' | 'app' | 'explore';
}) {
  const appLook = look === 'app';
  const exploreLook = look === 'explore';
  const [live, setLive] = React.useState(enabled);
  if (enabled && !live) setLive(true);

  // One spelling of the ids for every read, so these land on the end card's cache keys and a side
  // taken in one shows in the other. geo-chat and the graph format ids differently.
  const spaceId = normId(claim.space_id);
  const claimId = normId(claim.claim_entity_id);
  const claimRead = useQueryEntities({ where: { id: { in: [claimId] } }, first: 1, enabled: live });
  const entities = claimRead.entities;
  const response = useDebateClaimResponse({
    claimId,
    spaceId,
    row: null,
    entity: live ? (entities[0] ?? null) : null,
    savePromptSurface: 'feed',
  });

  return (
    <DebateClaimControls
      claimId={claimId}
      spaceId={spaceId}
      response={response}
      // The split band below already shows who voted; faces in the pills would read as the same
      // people a second time.
      showParticipants={false}
      endSlot={actions}
      wideEndSlot={wideActions}
      analyticsSurface="debate-card"
      className={appLook || exploreLook ? undefined : 'p-3'}
      summaryLayout={exploreLook ? 'results-reveal' : appLook ? 'results' : 'inline'}
      summaryClassName={appLook || exploreLook ? undefined : 'claim-card-summary-band'}
      look={look}
      // A card that has not asked yet, or whose read is in flight. Once the read settles without the
      // claim (an error, or nothing on the graph) the row says "Results unavailable".
      resultsPending={!response.isResponseKindResolved && (!live || claimRead.isLoading)}
    />
  );
}
