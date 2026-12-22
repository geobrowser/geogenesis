'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import cx from 'classnames';
import { motion } from 'framer-motion';
import { useAtom, useSetAtom } from 'jotai';
import { useRouter } from 'next/navigation';
import pluralize from 'pluralize';

import { capture } from '~/core/analytics';
import { ANALYTICS_BUILD_ID } from '~/core/analytics-opportunities';
import { resolveClaimResponseKind } from '~/core/claims/browse/use-claim-response-state';
import { useAnsweredClaimEntities } from '~/core/debates/answered-claim-entities';
import {
  type DebateClaimPositionSummary,
  type DebateLobbyGuestView,
  type DebateRematchClaim,
  type DebateRematchClaimPosition,
  type DebateRematchParticipant,
  type DebateRematchSession,
  type MatchmakingReadiness,
} from '~/core/debates/api';
import { type ClaimPickerEntity, useClaimEntitiesByIds } from '~/core/debates/claim-picker-page';
import { isClaimSpaceAllowed } from '~/core/debates/claim-space-allowlist';
import {
  DebateClaimCardSurface,
  type DebateClaimListId,
  sectionStartOffsets,
  useRecordClaimFilter,
} from '~/core/debates/debate-claim-card-surface';
import { markEnteringDebate } from '~/core/debates/debate-entry-intent';
import { useDebateGatewaySpaceScopes } from '~/core/debates/debate-gateway';
import { DebateRequestDialog } from '~/core/debates/debate-request-dialog';
import { DebateOpenElsewhereScreen } from '~/core/debates/debate-room-holding-screens';
import { claimDebateEntry, debateRoomClaimKey } from '~/core/debates/debate-tab-claims';
import { speakerLabel } from '~/core/debates/debater-name';
import { toDebatesPanel } from '~/core/debates/debates-panel-deep-link';
import { requestOpenRounds } from '~/core/debates/format-details';
import { defaultDebateFormatId, isOpenRoundsFormatId } from '~/core/debates/formats';
import {
  type FromThisDebateClaim,
  fromThisDebateCandidates,
  groupFromThisDebateByRound,
  useFromThisDebateList,
} from '~/core/debates/from-this-debate';
import {
  useAcceptDebateRematchRequest,
  useCreateDebateRematchRequest,
  useDebate,
  useDebateClaimsBySpaces,
  useDebateExtractedClaims,
  useDebateRematch,
  useDebateRematchClaims,
  useDebateRematchClaimsForIds,
  useForgetEndedRematch,
  useGeoChatAuth,
  useLeaveDebateRematch,
  useNotInterestedClaimIds,
  useRejectDebateRematchRequest,
  useRestoreRematchClaim,
} from '~/core/debates/hooks';
import { useDebateLobbyGuestView } from '~/core/debates/lobbies/lobby-guest-hooks';
import { useDebateReturnNavigation } from '~/core/debates/lobbies/lobby-return';
import {
  didLocallyLeaveRematch,
  markLocalRematchLeave,
  unmarkLocalRematchLeave,
} from '~/core/debates/local-debate-leave';
import {
  type ClaimResponseCounts,
  claimCountsKey,
  claimDebatability,
  orderByDebatability,
  useClaimResponseCounts,
} from '~/core/debates/matchmaking/claim-debatability';
import { claimRowKey } from '~/core/debates/matchmaking/claim-row-key';
import { type AnsweredState, useCollapseAnswered } from '~/core/debates/matchmaking/collapse-answered';
import { CollapsibleClaimSection } from '~/core/debates/matchmaking/collapsible-claim-section';
import { FacetFilterPills, type FacetPillOption } from '~/core/debates/matchmaking/facet-filter-pills';
import { debateActionAnalyticsAttributes } from '~/core/debates/matchmaking/hub-analytics';
import { HubFilterMenu, type HubFilterOption } from '~/core/debates/matchmaking/hub-filter-menu';
import { HubCardList, hubCardMotion } from '~/core/debates/matchmaking/hub-motion';
import { HubPillButton } from '~/core/debates/matchmaking/hub-pill-button';
import { HubQueryState, HubSkeleton, exploreClaimsAction } from '~/core/debates/matchmaking/hub-states';
import { HideAgreedSwitch, HideMyPositionsSwitch } from '~/core/debates/matchmaking/matches-only-switch';
import { MatchmakingClaimCard } from '~/core/debates/matchmaking/matchmaking-claim-card';
import { NewArrivalTag, NewArrivalsPill, useArrivalHold } from '~/core/debates/matchmaking/new-arrivals';
import { ScrollableTabRow } from '~/core/debates/matchmaking/scrollable-tab-row';
import {
  carriesEveryTopic,
  claimTopicsById,
  countBy,
  hasId,
  keepSelectableTopics,
  narrowingOptions,
  orderFacetOptions,
  toggleId,
  topicNameMatches,
  topicSuggestions,
  topicsFor,
} from '~/core/debates/matchmaking/topic-facets';
import { TopicSearchSuggestions } from '~/core/debates/matchmaking/topic-search-suggestions';
import { useDebouncedSearch } from '~/core/debates/matchmaking/use-debounced-search';
import { useDebouncedSelection } from '~/core/debates/matchmaking/use-debounced-selection';
import { useSpaceFilterMenu } from '~/core/debates/matchmaking/use-space-filter-selection';
import { useNewArrivalsFirst, useStableListOrder } from '~/core/debates/matchmaking/use-stable-list-order';
import { DEBATE_TAG_ID } from '~/core/debates/ontology';
import {
  type ParticipantPositionsByClaim,
  participantSidesOn,
  useParticipantPositions,
} from '~/core/debates/participant-positions';
import { useRecommendedClaimSections } from '~/core/debates/recommended-claims';
import { carryJoinIntentIntoDebate } from '~/core/debates/rematch-join-intent';
import { useRegisterRematchPanelContext } from '~/core/debates/rematch-panel-context';
import { RematchRequestControl, isRematchClaimRejected } from '~/core/debates/rematch-request-control';
import { useDebateRoomContext, useInDebateRoom, useRoomOpponentPresent } from '~/core/debates/rooms/room-context';
import { UNNAMED_OPPONENT } from '~/core/debates/rooms/room-copy';
import { RoomLeaveDialog } from '~/core/debates/rooms/room-leave-dialog';
import { roomLeaveNeedsConfirm } from '~/core/debates/rooms/room-presence';
import { DebateRoomPresenceIndicator, RoomLateNotice } from '~/core/debates/rooms/room-presence-indicator';
import { RoomWaitingStatus } from '~/core/debates/rooms/room-waiting-status';
import {
  type TaggedClaimFilters,
  tagDisplaySpaceId,
  useTaggedAnsweredCount,
  useTaggedClaims,
  useTaggedSpaceFacet,
  useTaggedTopicFacet,
} from '~/core/debates/tagged-claims';
import { useAgendaClaimFilter, useWithAdmittedClaims } from '~/core/debates/todays-claims/agenda-claim-filter';
import { AGENDA_ONLY_PICKER } from '~/core/debates/todays-claims/agenda-only-picker';
import { useClaimDebateCounts } from '~/core/debates/todays-claims/claim-debate-counts';
import { NO_AGENDAS, useDebateAgendas } from '~/core/debates/todays-claims/debate-agendas';
import { EARLIER_THIS_WEEK_SECTION, useTodaysSectionsOpen } from '~/core/debates/todays-claims/section-open-state';
import {
  type TodaysCardScope,
  agendaScopeIndex,
  todaysCardScope,
} from '~/core/debates/todays-claims/todays-claims-attribution';
import {
  orderAgendaSpaces,
  todaysSectionKey,
  todaysSectionsInOrder,
} from '~/core/debates/todays-claims/todays-claims-order';
import { useDebatersSpaceMembership } from '~/core/debates/todays-claims/use-debaters-space-membership';
import { useCanPublishDebateIn } from '~/core/debates/use-can-publish-debate-in';
import { useClaimSpaceAllowlist } from '~/core/debates/use-claim-space-allowlist';
import { useCurrentGeoChatUserId } from '~/core/debates/use-current-geo-chat-user-id';
import { isSpaceDebatePublishable, useDebatePublishableSpaces } from '~/core/debates/use-debate-publishable-spaces';
import { rematchBrowsingWindowLapsed, useLeaveRematchOnExit } from '~/core/debates/use-leave-rematch-on-exit';
import { useRelatedDebateClaims } from '~/core/debates/use-related-debate-claims';
import { useEffectOnceWhen } from '~/core/hooks/use-effect-once';
import { useEntityResponse, useEntityResponseIndexingSnapshot } from '~/core/hooks/use-entity-vote';
import { useHydrated } from '~/core/hooks/use-hydrated';
import { useInfiniteScrollSentinel } from '~/core/hooks/use-infinite-scroll-sentinel';
import { useLastSettled, useLastSettledState } from '~/core/hooks/use-last-settled';
import { useOpenClaimInSidePanel } from '~/core/hooks/use-open-claim-in-side-panel';
import { spaceLabel, useSpaceLabels } from '~/core/hooks/use-space-labels';
import { equals as idEquals, uuidToHex } from '~/core/id/normalize';
import { responsePositionLabel } from '~/core/responses/entity-response';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { normId } from '~/core/utils/norm-id';
import { getTopRankedSpaceId } from '~/core/utils/space/space-ranking';
import { validateSpaceId } from '~/core/utils/utils';
import { validateEntityId } from '~/core/utils/utils';

import { PILL_BUTTON_SECONDARY_CLASS_NAME, SmallButton } from '~/design-system/button';
import { Input } from '~/design-system/input';
import { Skeleton } from '~/design-system/skeleton';
import { tabGroupTabLinkStyles } from '~/design-system/tab-group';
import { Text } from '~/design-system/text';

import { ClaimResponseTag, firstName } from '~/partials/profile/claim-response-tag';

import { RematchPublishCard } from './rematch-publish-card';
import { RematchRequestCard } from './rematch-request-card';
import { RematchVoiceHeader } from './rematch-voice';
import { opponentLeftNoticeAtom, rematchHideAgreedAtom, rematchHideMyPositionsAtom } from '~/atoms';

const NO_PARTICIPANTS: DebateRematchParticipant[] = [];
const NO_CLAIMS: DebateRematchClaim[] = [];

/**
 * `explore` was renamed from `claims` with GEO-2861, to match the hub's own browse tab. `related`
 * joined with GEO-2758: claims sharing a topic with the one this pair just argued.
 *
 * Related is a tab rather than another Explore source because of where it sits in the question being
 * asked. Explore's sources are four answers to "which claims?" — a catalogue the viewer browses.
 * Related is not a way of browsing; it is the continuation of the debate that just happened, which is
 * why it is also where the pair land.
 *
 * `debate` is GEO-2870 phase 2, "From this debate": the claims extracted from the debate that just
 * finished, read from geo-chat's fast path (GEO-2868 option C) rather than waiting ~27 minutes for
 * the graph. Hidden from the picker by default (GEO-3585).
 *
 * `matches` is GEO-3148: the claims the two of you hold opposite sides on and have not debated, so
 * every one of them can be requested from its card. It replaced the "Matches only" switch that used
 * to narrow the opponent's tab — a setting most people never touched and the rest flipped back and
 * forth — and it is where the pair land whenever it has anything in it. `opponent` is "Their
 * positions" on screen and `positions` is "My positions"; the ids predate the labels.
 *
 * `todays` is GEO-3489, "Today's claims": every space's newest Debate agenda. It leads the strip
 * and the landing whenever an agenda lists a claim this pair can debate, because a claim listed today has no positions yet and so can never be a match.
 *
 * `lobby` is GEO-3995, "From the lobby": the highlights of the lobby this pair came from, in the
 * hosts' order, while that lobby is open. It leads the strip and the landing whenever it has a
 * claim, and is not in the strip at all for a pair who did not come from a lobby.
 */
type PickerTab = 'lobby' | 'todays' | 'matches' | 'related' | 'debate' | 'explore' | 'positions' | 'opponent';

/** A tab's answer to "is there anything here to land on", once its lookups have said. */
type LandingState = 'pending' | 'filled' | 'empty';

/** A list's landing state: unknown while its lookups are out, then whether it has any rows. */
function listLandingState(pending: boolean, rows: number): LandingState {
  return pending ? 'pending' : rows > 0 ? 'filled' : 'empty';
}

/**
 * GEO-3148. Where a pair land: the first of these tabs with something in it, and Explore — which
 * always has something — when none does. Agenda-only (GEO-3733) the fallback is Today's claims,
 * which draws its own empty state and its outages; Explore is in the strip but never a landing.
 *
 * Today’s claims first, then Matches, then previous-debate claims when their flag is enabled,
 * then Related, then everything the opponent has taken a side on, where a match is one press away.
 *
 * `null` while an earlier tab has not answered. Landing on a later one in that window would be
 * landing on a guess, and the landing is taken once: a tab whose answer arrives afterwards must not
 * move someone who is already reading a list.
 */
/** How many topics a search may match claims through on Explore. See `searchTopicIds`. */
const SEARCH_TOPIC_LIMIT = 20;

const NO_IDS: string[] = [];

/** The guest view's highlights: `null` unless the lobby is open (GEO-3995). */
const selectGuestViewHighlights = (view: DebateLobbyGuestView) => view.highlights;

export function resolveLandingTab(states: ReadonlyArray<readonly [PickerTab, LandingState]>): PickerTab | null {
  for (const [tab, state] of states) {
    if (state === 'pending') return null;
    if (state === 'filled') return tab;
  }
  return AGENDA_ONLY_PICKER ? 'todays' : 'explore';
}

/** What `feature_exposed` reports the landing as, so the analytics name the tabs as people see them. */
const LANDING_TAB_ANALYTICS_NAMES: Record<PickerTab, string> = {
  lobby: 'from_the_lobby',
  todays: 'todays_claims',
  matches: 'matches',
  debate: 'from_this_debate',
  related: 'related',
  opponent: 'their_positions',
  positions: 'my_positions',
  explore: 'explore',
};

/** GEO-3495. Each tab's list, as claim card impressions, requests and filter choices name it. */
const PICKER_TAB_LIST_IDS: Record<PickerTab, DebateClaimListId> = {
  matches: 'rematch_matches',
  debate: 'rematch_from_this_debate',
  related: 'rematch_related',
  opponent: 'rematch_their_positions',
  positions: 'rematch_my_positions',
  explore: 'rematch_explore',
  todays: 'todays_claims',
  lobby: 'rematch_from_the_lobby',
};

/**
 * One row per picker session saying where it landed and what each earlier tab held at the time
 * (GEO-3148). `feature_exposed` because it is already registered end to end: a new event name is
 * dropped by the runtime and the collector until both learn it.
 */
function captureLandingTab(properties: {
  rematchSessionId: string;
  tab: PickerTab;
  choseFirst: boolean;
  /** `null` for a pair who did not come from a lobby: no tab, and the event reads as before. */
  fromTheLobby: number | null;
  todaysClaims: number;
  matches: number;
  debateClaims: number;
  related: number;
  theirPositions: number;
}) {
  try {
    const instance = crypto.randomUUID();
    capture('feature_exposed', {
      feature_id: 'debate-rematch-landing-tab',
      // Bumped with GEO-3733, when the tabs became agenda-only and Explore left the strip, and with
      // GEO-3995, when a pair from a lobby can land on "From the lobby". Every session gets the new
      // version so the cohorts split by release; `from_the_lobby_count` marks the lobby pairs.
      feature_version: AGENDA_ONLY_PICKER ? 'geo-3995-v1' : 'geo-3148-v1',
      build_id: ANALYTICS_BUILD_ID,
      exposure_id: instance,
      presentation_instance_id: instance,
      measurement_version: 'growth-v2',
      rematch_session_id: properties.rematchSessionId,
      landing_tab: LANDING_TAB_ANALYTICS_NAMES[properties.tab],
      // The viewer picked a tab before the landing was decided, so they never saw it.
      chose_before_landing: properties.choseFirst,
      ...(properties.fromTheLobby !== null ? { from_the_lobby_count: properties.fromTheLobby } : {}),
      todays_claims_count: properties.todaysClaims,
      matches_count: properties.matches,
      from_this_debate_count: properties.debateClaims,
      related_count: properties.related,
      their_positions_count: properties.theirPositions,
    });
  } catch {
    /* Optional telemetry. */
  }
}
/**
 * GEO-2683. Where Explore draws its list from. Recommended, All claims, Featured and the viewer's
 * own positions are four answers to one question — "which claims?" — so they belong in a menu
 * rather than in four tabs the viewer has to notice appearing and disappearing.
 */
type ClaimsSource = 'recommended' | 'all' | 'mine';

/**
 * What Explore's menu can still offer.
 *
 * `mine` left it for a tab of its own, the way GEO-2863 promoted the hub's, and Featured left with
 * it — a curated cut of the same tag behind a menu most viewers never opened, which is the reason
 * the hub gives for dropping it there. What remains is the curator's page for this pairing, where
 * one exists, and everything else; the menu draws itself only when both are on offer.
 */
type ExploreSource = Exclude<ClaimsSource, 'mine'>;

const CLAIMS_SOURCE_LABELS: Record<ExploreSource, string> = {
  recommended: 'Recommended',
  all: 'All claims',
};

/** Stable identity so the hydration below doesn't restart whenever Featured isn't the source. */

/**
 * The claims one participant has taken a side on, newest response first — the order the graph
 * returns them in, which the grouping keeps.
 *
 * Both the opponent's tab and Explore's "My positions" are this question asked about one of the two
 * debaters, and `positions` already covers both, so neither costs a lookup of its own.
 */
function claimIdsAnsweredBy(byClaim: ParticipantPositionsByClaim, profileSpaceId: string | null): string[] {
  if (!profileSpaceId) return [];

  const ids: string[] = [];
  for (const [claimId, rows] of byClaim) {
    if (rows.some(row => idEquals(row.profileSpaceId, profileSpaceId))) ids.push(claimId);
  }

  return ids;
}

/** Each claim and space a person answered in: where their list's rows are drawn, and counted. */
function claimsAnsweredBy(
  byClaim: ParticipantPositionsByClaim,
  profileSpaceId: string | null
): Array<{ claimEntityId: string; spaceId: string }> {
  if (!profileSpaceId) return [];
  return [...byClaim.values()].flatMap(rows =>
    rows
      .filter(row => idEquals(row.profileSpaceId, profileSpaceId))
      .map(row => ({ claimEntityId: row.claimId, spaceId: row.spaceId }))
  );
}

/**
 * How debatable a row is for whoever holds `holderPosition` on it (GEO-3527), from the counts in the
 * space its card is drawn for.
 */
function rowDebatability(
  row: DebateRematchClaim,
  holderPosition: boolean | null,
  counts: ReadonlyMap<string, ClaimResponseCounts>
) {
  return claimDebatability(counts.get(claimCountsKey(row.claim.claim_entity_id, row.claim.space_id)), holderPosition);
}

/** Each rejoin already retries its request; these space out whole attempts when all of those fail. */
const ROOM_REJOIN_ATTEMPTS = 3;
const ROOM_REJOIN_RETRY_MS = 15_000;

export function DebateRematchPageClient({ sessionId }: { sessionId: string }) {
  const router = useRouter();
  const { consume: consumeDebateReturnDestination, returnsToLobby } = useDebateReturnNavigation();
  // The room owns this session rather than the other way round, so two of the page's exits change
  // shape inside one: see the terminal-status effect and `leave` below.
  const inDebateRoom = useInDebateRoom();
  const roomPresence = useDebateRoomContext()?.presence ?? null;
  const roomRejoin = useDebateRoomContext()?.rejoin;
  const rejoinedForRef = React.useRef<string | null>(null);
  const rejoinFailuresRef = React.useRef({ sessionId: '', count: 0 });
  // Bumped to run the effect again after a failed rejoin, since the ended session itself will not change.
  const [rejoinRetry, setRejoinRetry] = React.useState(0);
  const { ready: geoChatReady, authenticated: geoChatAuthenticated } = useGeoChatAuth();
  const currentUserId = useCurrentGeoChatUserId();
  /**
   * The viewer's geo-chat id is still coming.
   *
   * `useCurrentGeoChatUserId` answers from the stored session synchronously, and exchanges a token
   * for it when there is none — a fresh tab, cleared storage, the first visit after signing in. In
   * that window neither participant can be picked out of the session, so every list keyed on one of
   * them comes back empty for a reason that has nothing to do with what anybody holds. The lists
   * wait it out rather than reporting it: "they haven't responded yet" and a badge reading `0` are
   * both specific claims, and on the tab the picker opens on they are the first thing a returning
   * pair reads.
   *
   * Gated on being signed in, not merely on the id being absent. Signed out it never arrives, and a
   * list that waited on it would wait for the whole visit.
   */
  const viewerIdentityUnresolved = geoChatAuthenticated && currentUserId === null;
  const exitStartedRef = React.useRef(false);
  const queryClient = useQueryClient();
  const retryFailedLookups = React.useCallback(() => {
    void queryClient.refetchQueries({ predicate: query => query.state.status === 'error' });
  }, [queryClient]);
  const leaveRequestedRef = React.useRef(false);
  const sessionSeenLiveRef = React.useRef<string | null>(null);
  const setOpponentLeftNotice = useSetAtom(opponentLeftNoticeAtom);
  const sessionQuery = useDebateRematch(sessionId);
  const [search, setSearch] = React.useState('');
  const { value: debouncedSearch, pending: searchSettling } = useDebouncedSearch(search);

  const [spaceIds, setSpaceIds] = React.useState<string[]>([]);
  const [topicIds, setTopicIds] = React.useState<string[]>([]);
  /**
   * The tab the viewer picked, and the session they picked it on.
   *
   * Left unset until they pick, so the landing tab below stays a derivation rather than a value
   * fixed before the lookups it depends on have settled.
   *
   * Kept with its session for the same reason the warm-up below is: the route reuses this component
   * when it moves between rematches, and this is the one piece of state that is *about the pair*.
   * A viewer who opened Explore with one opponent arrived at the next one still on Explore — past
   * the tab that exists to say what that person has already taken a side on, which is the whole
   * reason the picker opens there.
   */
  const [chosenTab, setChosenTab] = React.useState<{ sessionId: string; tab: PickerTab } | null>(null);
  /**
   * Where this session landed (GEO-3148), latched once — see `resolveLandingTab`. Kept with its
   * session for the same reason as `chosenTab`: the next pair are landed afresh.
   */
  const [landing, setLanding] = React.useState<{ sessionId: string; tab: PickerTab } | null>(null);
  const [hideMyPositions, setHideMyPositions] = useAtom(rematchHideMyPositionsAtom);
  const [hideAgreed, setHideAgreed] = useAtom(rematchHideAgreedAtom);
  // Left unset until the viewer picks one: Recommended is the best default when a curator has put
  // something together for this pairing, and it doesn't exist otherwise. Deciding in state would
  // fix the default before that lookup settles.
  const [chosenSource, setChosenSource] = React.useState<ExploreSource | null>(null);

  // A choice is about the pair it was made with: the next opponent is landed afresh (GEO-3148).
  const setTab = React.useCallback((next: PickerTab) => setChosenTab({ sessionId, tab: next }), [sessionId]);

  const savedClaimsQuery = useDebateRematchClaims(sessionId);
  const createRequest = useCreateDebateRematchRequest(sessionId);
  const leaveSession = useLeaveDebateRematch(sessionId);
  const forgetEndedRematch = useForgetEndedRematch();
  const acceptRequest = useAcceptDebateRematchRequest();
  const rejectRequest = useRejectDebateRematchRequest();
  const restoreClaim = useRestoreRematchClaim();
  const session = sessionQuery.data ?? null;
  const participants = React.useMemo(() => session?.participants ?? NO_PARTICIPANTS, [session?.participants]);
  // A session opened from a profile challenge has no source debate, so nothing to exclude.
  const sourceDebateQuery = useDebate(session?.source_debate_id ?? '', Boolean(session?.source_debate_id));

  // Both participants' sides on every claim, straight from the knowledge graph. A position is an
  // on-chain claim response; geo-chat only mirrors them, a hundred claim ids per request. This is
  // one query for both people, and it is what the opponent's tab is a list of.
  // The viewer's own personal space id, so `useParticipantPositions` can show their in-flight
  // writes without waiting on the indexer (GEO-2784). Derived before the hook because the overlay
  // has to be attributed to somebody — an unattributed optimistic row would be filtered straight
  // back out by `participantSidesOn`, which matches on the current participants' space ids.
  const localParticipant =
    currentUserId === null ? null : (participants.find(participant => participant.user_id === currentUserId) ?? null);
  // The other debater's responses show as soon as geo-chat reports them, ahead of the graph (GEO-3505).
  const positions = useParticipantPositions(participants, localParticipant?.profile_space_id ?? null, {
    liveFrom:
      currentUserId === null
        ? null
        : (participants.find(participant => participant.user_id !== currentUserId)?.profile_space_id ?? null),
  });

  const remoteParticipant =
    currentUserId === null ? null : (participants.find(participant => participant.user_id !== currentUserId) ?? null);
  const remoteName = speakerLabel(remoteParticipant ?? {});
  /** For the buttons and the line that name them (GEO-3148): "See Jenna’s positions" fits a pill. */
  const remoteFirstName = remoteName.trim().split(/\s+/)[0] || remoteName;

  // The claims the opponent has taken a side on, newest response first — the graph returns them in
  // that order, and the grouping keeps it.
  const opponentClaimIds = React.useMemo(
    () => claimIdsAnsweredBy(positions.byClaim, remoteParticipant?.profile_space_id ?? null),
    [positions.byClaim, remoteParticipant]
  );

  // Those ids are all the graph hands back; the claim itself — name, description, home space,
  // whether it is factual, topics — is a second, narrow lookup. Asked for by *person* rather than by
  // those ids (GEO-2656), so it runs alongside positions instead of waiting for them: the badge
  // used to sit behind positions and then this, one after the other.
  const opponentEntitiesQuery = useAnsweredClaimEntities(remoteParticipant?.profile_space_id ?? null, opponentClaimIds);

  // The opponent is whichever participant isn't the local user; both drive the curated lookup.
  const participantSpaceIds = React.useMemo(
    () => participants.map(participant => participant.profile_space_id),
    [participants]
  );
  // Curated claims are picked by hand, so they can be ones the opponent has never answered. The
  // hook hands back their entities along with the sections, and they join the same pool — so the
  // session lookup, response kinds and the cards treat them like any other claim.
  const {
    sections: recommendedSections,
    claimEntities: recommendedEntities,
    isLoading: recommendedLoading,
  } = useRecommendedClaimSections(AGENDA_ONLY_PICKER ? NO_IDS : participantSpaceIds);

  const recommendedClaimIds = React.useMemo(
    () => [...new Set(recommendedSections.flatMap(section => section.claimIds))],
    [recommendedSections]
  );

  // Featured spaces plus the ones the viewer belongs to. It narrows the All tab, which browses the
  // whole published corpus and would otherwise offer claims from spaces the viewer has nothing to do
  // with.
  //
  // The other two tabs are deliberately outside it. Each is bounded by an explicit source — one
  // person's own responses, or one page from a curator space this build trusts by id — so neither
  // can fan out the way browsing can, and the viewer's *own* space membership says nothing about
  // whether the source is worth showing. Applying it there emptied both tabs in the ordinary case:
  // a debater's claims live in their personal space, which nobody else is a member of, so the
  // opponent's positions and a curator's page were dropped wholesale on the other side.
  const { allowlist: spaceAllowlist, isLoading: allowlistLoading } = useClaimSpaceAllowlist();

  // While it is still resolving there is no telling an allowed space from one the viewer has
  // nothing to do with. Every list waits for it rather than showing the unfiltered set and
  // trimming it under the viewer — a lookup that settled without an answer leaves this false and
  // falls through to the unfiltered list, since too wide beats never filling. The wait is the
  // allowlist alone: the lists' own lookups run alongside it, so they are ready when it lands.
  const allowlistPending = spaceAllowlist === null && allowlistLoading;

  // The acceptor's editor spaces are the authoritative answer, and the same set the publish sweep
  // works from. The space-type test is kept alongside rather than replaced by it: the two fail
  // differently, and when this list is unknown — no acceptor configured, a failed lookup — the
  // type test still rules out the case that actually bit us, claims living in a personal space.
  //
  // This lookup answers `null` for *unknown* — a load in flight and a failed one alike — and
  // `isSpaceDebatePublishable` reads null as "don't filter", so it fails open.
  const { publishableSpaceIds, isLoading: publishableSpacesLoading } = useDebatePublishableSpaces();

  /* -----------------------------------------------------------------------------------------------
   * GEO-2758. Related claims: the tab the pair land on straight out of a debate.
   *
   * Discovery lives in `useRelatedDebateClaims` rather than here, because the debate room runs the
   * same hook while the debate is still going. The chain from a claim to a list of neighbours is
   * three serial requests, and run from here it is a second of tab strip arriving after the page
   * did — the thing that made the tab flash into place. Run from the room, the answer is already in
   * the cache by the time the pair get here.
   * ---------------------------------------------------------------------------------------------*/

  const related = useRelatedDebateClaims({ claim: sourceDebateQuery.data?.claim, enabled: !AGENDA_ONLY_PICKER });
  const relatedSourceSpaceId = related.spaceId;
  const relatedClaimIds = related.claimIds;

  const relatedEntitiesByIdQuery = useClaimEntitiesByIds(relatedClaimIds);
  const relatedClaimsQuery = useDebateRematchClaimsForIds(sessionId, relatedClaimIds);

  /**
   * Turning discovery's ids into rows, as opposed to finding them. Named once so the tab's error
   * state and the decision to keep the tab at all cannot disagree about which failures are which.
   */
  const relatedRowsError = relatedEntitiesByIdQuery.error ?? relatedClaimsQuery.error ?? null;

  /* -----------------------------------------------------------------------------------------------
   * GEO-3995. "From the lobby": the highlights of the lobby this pair came from, in the hosts' order.
   *
   * The lobby is the session's, so both of the pair read the same one. Read through the lobby's
   * public guest view rather than the member read: either of the pair may have left the roster or be
   * stepped out, and the guest view answers anyone. It is `null` unless the lobby is open, which is
   * exactly when the tab goes, and polling stops there. The picker hears no lobby events, so it polls.
   * ---------------------------------------------------------------------------------------------*/
  // A geo-chat from before #408 (a rollback) sends no `lobby_id` at all: then the debate this session
  // follows names it, one step back. An explicit `null` is geo-chat saying there is none.
  const lobbyIdFromSourceDebate = session !== null && session.lobby_id === undefined;
  const lobbyId = lobbyIdFromSourceDebate ? (sourceDebateQuery.data?.lobby_id ?? null) : (session?.lobby_id ?? null);
  const lobbyIdPending = lobbyIdFromSourceDebate && sourceDebateQuery.isLoading;
  const lobbyHighlightsQuery = useDebateLobbyGuestView(lobbyId ?? '', {
    enabled: lobbyId !== null,
    poll: 'while-open',
    select: selectGuestViewHighlights,
  });
  /** Until the session and its lobby's guest view have answered, which claims the lobby adds is unknown. */
  const lobbyDiscoveryPending =
    sessionQuery.isLoading || lobbyIdPending || (lobbyId !== null && lobbyHighlightsQuery.isLoading);
  /** The highlighted claims, top first, each once; empty with no lobby, while it loads, or once it closes. */
  const lobbyClaimIds = React.useMemo(() => {
    const highlights = lobbyHighlightsQuery.data?.highlights ?? [];
    return [...new Set(highlights.map(highlight => normId(highlight.claim.claim_entity_id)))];
  }, [lobbyHighlightsQuery.data]);
  /** The space each highlight was made in: where the lobby offered it, so where the card is drawn. */
  const lobbySpaceByClaim = React.useMemo(() => {
    const spaces = new Map<string, string>();
    for (const highlight of lobbyHighlightsQuery.data?.highlights ?? []) {
      const claimId = normId(highlight.claim.claim_entity_id);
      if (!spaces.has(claimId)) spaces.set(claimId, highlight.claim.space_id);
    }
    return spaces;
  }, [lobbyHighlightsQuery.data]);
  const lobbyEntitiesQuery = useClaimEntitiesByIds(lobbyClaimIds);
  const lobbyClaimsQuery = useDebateRematchClaimsForIds(sessionId, lobbyClaimIds);
  const lobbyRowsError = lobbyEntitiesQuery.error ?? lobbyClaimsQuery.error ?? null;

  /* -----------------------------------------------------------------------------------------------
   * GEO-3489. Today's claims: every space's newest Debate agenda.
   *
   * The agendas, the claims they list and geo-chat's rows for those are asked for up front, like the
   * other tabs', because the pair land here. So are each claim's debates since its listing and the
   * debaters' membership of the agendas' spaces: both decide the order, and the order is set once.
   * ---------------------------------------------------------------------------------------------*/
  const todaysAgendasQuery = useDebateAgendas();
  // Every agenda's claims and spaces, before publishability says which count: the rows and each
  // space's type are looked up for all of them, so they are ready when it does.
  const todaysClaimIds = todaysAgendasQuery.claimIds;
  /**
   * GEO-3733, GEO-3775. Every claim an agenda lists this week, as the positions tabs and Explore are
   * narrowed to. Taken from the agenda rows alone, before publishability and before the claims are
   * resolved, so those tabs wait on the agendas alone and not on every space's type: the rows are
   * still dropped by `canPublishDebateIn` as before.
   * Deliberately wider than Today's claims by one case: an agenda in a space this pair could not
   * publish into still admits its claims here, drawn and published in a space they can. gaia already
   * serves agendas from debate spaces only, so that is a curated claim either way.
   * An outage with no agenda claims in hand goes to those tabs as an error rather than reading as "no
   * positions"; one that leaves claims in hand (a background refetch) keeps what it has, as Today's
   * claims does. The same filter as the Debates panel's, one request with Today's claims.
   */
  const agendaOnlyFilter = useAgendaClaimFilter(AGENDA_ONLY_PICKER);
  /**
   * GEO-3995: the lobby's highlights pass on every tab the agendas narrow, whatever the agenda (or,
   * after GEO-3943, Featured) says. With no open lobby nothing is admitted and this is the agendas'.
   */
  const agendaFilter = useWithAdmittedClaims(agendaOnlyFilter, lobbyClaimIds);
  const agendaFilterPending = agendaFilter.pending;
  const agendaFilterError = agendaFilter.error;
  const todaysSpaceIds = todaysAgendasQuery.spaceIds;
  const todaysClaimsQuery = useDebateRematchClaimsForIds(sessionId, todaysClaimIds);

  /* -----------------------------------------------------------------------------------------------
   * GEO-2870 phase 2. "From this debate": the claims geo-chat extracted from the debate this session
   * came out of, read from its fast path. Polled while the payload can still change; listed
   * append-only (D4) so a claim never moves under someone reading it.
   *
   * Each claim's id is geo-chat's graph match, or the stable id it minted (D1) — the id the publisher
   * creates the claim under. A matched claim is already in the graph and requestable now. A minted
   * one is not until it is published: geo-chat resolves every request against the graph and refuses
   * an id it cannot find (`claim_not_found`), and a position on it would be a vote on an entity that
   * does not exist yet. Option A publishes minted claims a minute or two after extraction rather
   * than with the debate (`/api/debates/publish-claims-sweep`). The graph lookup below is what
   * splits the two. An unpublished claim is held back until the graph has it (GEO-3312): drawn
   * without controls, it was a card nobody could act on, and every card then changed shape under
   * the reader a minute later.
   * ---------------------------------------------------------------------------------------------*/
  const sourceDebateId = session?.source_debate_id ?? null;
  const featureFlagsHydrated = useHydrated();
  const previousDebateClaimsEnabled = useFeatureFlag('previousDebateClaims');
  const debateOffered = !AGENDA_ONLY_PICKER && previousDebateClaimsEnabled && sourceDebateId !== null;
  const extractedClaimsQuery = useDebateExtractedClaims(sourceDebateId ?? '', debateOffered);
  const notInterested = useNotInterestedClaimIds(debateOffered);
  const notInterestedIds = React.useMemo(() => new Set(notInterested.ids.map(normId)), [notInterested.ids]);
  const debateCandidates = React.useMemo(
    () =>
      debateOffered && extractedClaimsQuery.data ? fromThisDebateCandidates(extractedClaimsQuery.data.payload) : null,
    [debateOffered, extractedClaimsQuery.data]
  );
  // A claim somebody has a request open on stays listed even if the final pass drops it (D4).
  const openRequestClaimId =
    session?.status === 'request_pending' && session.request ? normId(session.request.claim.claim_entity_id) : null;
  const openRequestClaimIds = React.useMemo(
    () => new Set(openRequestClaimId ? [openRequestClaimId] : []),
    [openRequestClaimId]
  );
  const debateList = useFromThisDebateList(debateCandidates, openRequestClaimIds, sessionId);
  // The list holds its last answer during refetches. Turning the flag off must also stop hydrating it.
  const debateClaimIds = React.useMemo(
    () => (debateOffered ? debateList.map(claim => claim.id) : NO_IDS),
    [debateList, debateOffered]
  );
  // Polled while any is missing: the early claims publish puts them on the graph a minute or two
  // after geo-chat extracts them (GEO-2870 option A), and each claim joins the list when it lands.
  const debateEntitiesQuery = useClaimEntitiesByIds(debateClaimIds, { pollMissingMs: DEBATE_CLAIM_PUBLISH_POLL_MS });
  const debateEntitiesById = React.useMemo(
    () => new Map(debateEntitiesQuery.entities.map(entity => [normId(entity.id), entity])),
    [debateEntitiesQuery.entities]
  );
  // Only ids the graph knows go to geo-chat's row lookup, which resolves every id it is handed
  // against the graph — an unpublished one would cost the batch it rides in.
  const publishedDebateClaimIds = React.useMemo(
    () => debateClaimIds.filter(claimId => debateEntitiesById.has(claimId)),
    [debateClaimIds, debateEntitiesById]
  );
  const debateRowsQuery = useDebateRematchClaimsForIds(sessionId, publishedDebateClaimIds);
  /** Extraction can still add claims: the media job has not reached its last write. */
  const debateExtractionRunning = debateOffered && extractedClaimsQuery.data?.final !== true;

  // The whole chain, enumerated once, so the gates below cannot each wait on a different subset of
  // it — the mistake that let one gate pass while another was still waiting. The source debate is
  // this page's own hop; the rest belongs to the hook.
  const relatedDiscoveryError = sourceDebateQuery.error ?? related.error ?? null;
  const relatedDiscoveryPending = sourceDebateQuery.isLoading || related.isLoading;

  /**
   * Whether discovery is still working, which is the first half of whether the tab is offered. A
   * failure decides it as surely as an answer does, so nothing still in flight is waited on past
   * that point.
   *
   * Nothing to discover reads as decided, without asking the session whether it came out of a
   * debate: a session from a profile challenge disables the source-debate query, and no claim
   * disables the two behind it, so there is nothing in flight to be undecided about. The gate on
   * `source_debate_id` this used to carry was the same question asked twice.
   *
   * The session lookup itself counts, though, and leaving it out reintroduced the flicker one step
   * earlier: until it lands there is no `source_debate_id` to disable anything *with*, so discovery
   * is idle for a reason that says nothing, the strip drew without Related, and the tab appeared and
   * moved the pair the moment the session arrived. Usually already warm — the room holds this same
   * session while the debate runs — so this is a window that mostly does not happen.
   */
  const relatedPending = sessionQuery.isLoading || (relatedDiscoveryError === null && relatedDiscoveryPending);

  /**
   * A tab the viewer picked, where it is this session's.
   *
   * Read here rather than at the landing decision below, because two queries are gated on Explore
   * being open and the resolved tab is not available yet — it waits on the Related rows, which wait
   * on those queries. The choice and the latched landing are both state, so asking them instead
   * cannot loop: Explore is reached by picking it or by landing there, and nothing else.
   */
  const chosenForSession = chosenTab?.sessionId === sessionId ? chosenTab.tab : null;
  const landedForSession = landing?.sessionId === sessionId ? landing.tab : null;

  /** Whether the viewer is in the browse tab — chosen, or landed on with nothing else to show. */
  const browsing = (chosenForSession ?? landedForSession) === 'explore';

  /** Likewise for their own positions, which is now a tab rather than a source inside that one. */
  const viewingPositions = chosenForSession === 'positions';

  // GEO-2683. Fetched only when Featured is the source on screen — it is one option in a menu, and
  // the other two answer for themselves.
  //
  // Narrowed by the viewer's allowlist, unlike Recommended. Recommended is one page from a space
  // this build trusts by id; Featured is a tag anyone's space can carry, so it fans out across the
  // corpus the way All claims does and is bounded the same way.
  const hasRecommended = recommendedSections.length > 0;
  /**
   * All claims, always — the option that leads the menu, and the hub's default, so Explore means the
   * same thing on both surfaces from the first render as well as in the order it offers.
   *
   * Recommended is offered *first* where a curator has made a page for this pair, and is not what
   * the tab opens on. It used to be, and that cost more than it was worth: the landing source could
   * not be decided until the curated lookup settled — "no curator page" and "not yet" being one
   * answer until it lands — so every viewer waited on a lookup most of them would find nothing in,
   * before the list they were going to see could even start. Leading the menu says the same thing
   * about a curator's work without holding the tab up to say it.
   *
   * And a Recommended *choice* does not outlive the pairing it was made for. The route reuses this
   * component between rematches, and a curator's page is assembled for one pair — so a viewer who
   * picked Recommended with one opponent arrived at the next one on a source that pairing has no
   * page for: the trigger read "Recommended", the menu no longer offered it, and the list under it
   * said nothing was recommended. The other three sources are cuts of the corpus and mean the same
   * thing whoever you are facing, so only this one is let go.
   *
   * Derived rather than written back, so the choice survives: returning to the pairing that *does*
   * have a page opens on it again, which is what the viewer asked for when they picked it.
   *
   * Only once the lookup has settled, because that same ambiguity applies to letting go of it:
   * coercing while it is in flight would drop the viewer off Recommended and put them back a moment
   * later.
   */
  const chosenRecommendedIsGone = chosenSource === 'recommended' && !recommendedLoading && !hasRecommended;
  // The tab answers first: Positions is its own now, so the menu below only ever chooses between
  // the curator's page and everything else.
  const source: ClaimsSource = viewingPositions ? 'mine' : chosenRecommendedIsGone ? 'all' : (chosenSource ?? 'all');

  /**
   * "Positions": the viewer's own side of the lookup the opponent's tab reads.
   *
   * `positions` already covers both debaters, so the ids are free. The entities behind them and
   * geo-chat's rows for those used to wait until the tab was opened — a lookup for a list nobody
   * had asked for. The tab carries a count now, and a count has to be of the rows the tab will
   * actually list: `participantClaimRows` drops claims this session has already ruled out and
   * claims in spaces that cannot carry a published debate, so a number taken from `positions`
   * alone would sit above the list it describes. That is the same confident-and-wrong badge
   * GEO-2656 took out of the opponent's tab, so the lookup runs with the opponent's instead.
   */
  const viewerClaimIds = React.useMemo(
    () => claimIdsAnsweredBy(positions.byClaim, localParticipant?.profile_space_id ?? null),
    [localParticipant, positions.byClaim]
  );
  // By person, alongside positions, for the same reason as the opponent's.
  const viewerEntitiesQuery = useAnsweredClaimEntities(localParticipant?.profile_space_id ?? null, viewerClaimIds);

  // GEO-3527. The agree / disagree counts each person's list is ordered by, for every claim they
  // answered, in the space they answered it in — which is the space a row on their list is drawn
  // for, since a row only lists where its person holds a side. Keyed on positions rather than the
  // rows, so they run alongside the entity and session lookups instead of after them; and one per
  // person, so the viewer answering something new re-asks their own list's counts, not the
  // opponent's.
  const opponentCounts = useClaimResponseCounts(
    React.useMemo(
      () => claimsAnsweredBy(positions.byClaim, remoteParticipant?.profile_space_id ?? null),
      [positions.byClaim, remoteParticipant]
    )
  );
  const viewerCounts = useClaimResponseCounts(
    React.useMemo(
      () => claimsAnsweredBy(positions.byClaim, localParticipant?.profile_space_id ?? null),
      [localParticipant, positions.byClaim]
    )
  );
  // Both graph-sourced options, one pipeline (GEO-2771).
  //
  // Featured and All are the same question asked of two tags — which claims carry it — so All joins
  // the machinery Featured already had rather than paging geo-chat's whole corpus for a list of 312.
  // Recommended is the exception: it is the curator's own page, not a tag.
  //
  // Gated on the tab too: a remembered source shouldn't keep a graph query alive behind the
  // opponent's positions, which draw from somewhere else entirely.
  //
  // Once, before that gate applies. GEO-2861 moved the landing tab to the opponent's positions,
  // which left Explore's whole chain to start from cold on the click that opens it — a paged
  // catalog and two facets, and then geo-chat's rows keyed on the ids the catalog comes back with,
  // which cannot start until it has. On the old landing tab all of that ran while the page was
  // still painting; behind a click it is a wait with a viewer watching it.
  //
  // So the browse source is fetched once while the viewer is on the tab they landed on, and from
  // then on the tab decides as before — the rule this weakens is "don't keep a query alive behind
  // the opponent's positions", and one warm-up is not keeping anything alive.
  //
  // It costs the same whichever tag is showing, which is why it can carry All claims as the landing
  // source: the catalog is one page of fifty however large the tag is, and both facets are narrowed
  // by the viewer's eligible spaces before they count anything. What a viewer who never opens
  // Explore pays for is a page and two counts, not a corpus.
  //
  // The effect that ends it is below `taggedClaimsQuery`, which is the last hop it waits for.
  const claimsTagId = DEBATE_TAG_ID;
  // Kept with the session it was spent on, the way `useCurrentGeoChatUserId` keeps its id with the
  // account. The route reuses this component when it moves between rematches — `useLastSettled`
  // takes `sessionId` as its reset key for the same reason — so a bare boolean would say "already
  // warm" for a session whose rows had never been asked for, and the second rematch of a sitting
  // would open Explore cold. The rows lookup is keyed on the session; the warm-up has to be too.
  const [warmedSessionId, setWarmedSessionId] = React.useState<string | null>(null);
  const browseWarmed = warmedSessionId === sessionId;
  const taggedEnabled = (browsing || !browseWarmed) && source === 'all';
  // What goes to the server, so the page and both facet menus describe the same set of spaces.
  //
  // Two of the three gates can be sent; one cannot. The viewer's allowlist and the acceptor's
  // editor spaces are both resolved sets that answer independently of this query. The *space-type*
  // test is the one that cannot go: `canPublishDebateIn`'s type check is built from `candidateSpaceIds`, which
  // is derived from this query's own results, so sending it would make the query depend on its own
  // answer. It stays a client gate below.
  //
  // Sending only the allowlist left the topic facet counting claims in spaces the acceptor cannot
  // publish into — topics whose every claim `tagDisplaySpaceId` then drops, so picking one could
  // only ever produce an empty list. That is GEO-2653 again, and the hub already sends the
  // intersection for exactly this reason.
  const eligibleSpaceIds = React.useMemo(() => {
    // `null` from either is "unknown", which must not filter — see `useDebatePublishableSpaces`.
    if (spaceAllowlist === null) return null;
    if (publishableSpaceIds === null) return [...spaceAllowlist];
    return [...spaceAllowlist].filter(spaceId => isSpaceDebatePublishable(spaceId, publishableSpaceIds));
  }, [publishableSpaceIds, spaceAllowlist]);

  const { value: debouncedTopicIds, pending: topicsSettling } = useDebouncedSelection(topicIds);

  // "Hide my positions" goes out with the query (GEO-2894): the server leaves out the claims the
  // viewer already holds a position on, so a page is fifty rows that can be shown and the facets
  // count the same set. Keyed on the stored preference rather than on the tab, because the catalogue
  // is warmed from the opponent's tab and has to be the list Explore will read.
  //
  // Held until the viewer's own participant row is known, or the first page would be the unfiltered
  // one and the answered claims would be drawn and taken back.
  const excludeAnsweredBy = hideMyPositions ? (localParticipant?.profile_space_id ?? null) : null;
  const excludePending =
    hideMyPositions && localParticipant === null && (sessionQuery.isLoading || viewerIdentityUnresolved);

  const searchedTaggedFilters = React.useMemo<TaggedClaimFilters>(
    () => ({
      search: debouncedSearch,
      topicIds: debouncedTopicIds,
      spaceIds,
      // Spaces are AND here, like topics: one row of pills that narrow together (GEO-3223).
      spaceMatch: 'all',
      eligibleSpaceIds,
      excludeAnsweredBy,
      // GEO-3775: agenda claims only, answered by the server (`null` with the switch off).
      onlyClaimIds: agendaFilter.ids,
    }),
    [agendaFilter.ids, debouncedSearch, debouncedTopicIds, eligibleSpaceIds, excludeAnsweredBy, spaceIds]
  );
  /**
   * What the tagged query waits on before it can be asked the right question. The agendas too: asked
   * before they answer, the list would be the whole tag or nothing. Failed, there is nothing to ask.
   */
  // And the lobby's highlights (GEO-3995), which `agendaFilter` admits: asked before they answer, the
  // warm-up would fill a key Explore never opens and every read would go out again once they do.
  const taggedScopePending =
    allowlistPending || excludePending || agendaFilterPending || Boolean(agendaFilterError) || lobbyDiscoveryPending;

  /**
   * The tag's topics under every filter but the search (GEO-3223) — what the search box matches
   * topic names against, for its suggestions and for the claims it reaches through a topic.
   *
   * Not the topic menu's facet, which is counted over the search's results: a topic the text names
   * but no text match carries would never appear there, and that is the topic the search is for.
   * With nothing typed this is the same request as the menu's, so it costs one only while searching,
   * and then once per filter rather than per keystroke.
   */
  const unsearchedTaggedFilters = React.useMemo<TaggedClaimFilters>(
    () => ({ ...searchedTaggedFilters, search: '' }),
    [searchedTaggedFilters]
  );
  const unsearchedTaggedTopics = useTaggedTopicFacet(
    claimsTagId,
    unsearchedTaggedFilters,
    taggedEnabled && !taggedScopePending
  );
  // Every topic the text names, not only the few suggested: a claim reached through any of them
  // answers the search. Capped, so a short query cannot widen the list to most of the tag.
  const searchTopicIds = React.useMemo(
    () =>
      debouncedSearch
        ? topicSuggestions(
            unsearchedTaggedTopics.topics,
            debouncedSearch,
            debouncedTopicIds,
            0,
            SEARCH_TOPIC_LIMIT
          ).map(topic => topic.id)
        : NO_IDS,
    [debouncedSearch, debouncedTopicIds, unsearchedTaggedTopics.topics]
  );
  const taggedFilters = React.useMemo<TaggedClaimFilters>(
    () => (searchTopicIds.length > 0 ? { ...searchedTaggedFilters, searchTopicIds } : searchedTaggedFilters),
    [searchTopicIds, searchedTaggedFilters]
  );

  // One ranked, filtered page of the tag at a time (GEO-2798), carrying its own topics and its
  // "Is factual" value — so there is no entity lookup behind it and no corpus held to show the top
  // of it. Held while the allowlist is still resolving, or the first page would be scoped to every
  // space and then narrowed under the viewer.
  const {
    claims: taggedCatalog,
    isLoading: taggedCatalogLoading,
    error: taggedCatalogError,
    hasNextPage: taggedHasNextPage,
    fetchNextPage: fetchNextTaggedPage,
    isFetchingNextPage: taggedFetchingNextPage,
    totalCount: taggedTotalCount,
  } = useTaggedClaims(claimsTagId, taggedFilters, taggedEnabled && !taggedScopePending);

  const taggedTopicFacet = useTaggedTopicFacet(claimsTagId, taggedFilters, taggedEnabled && !taggedScopePending);
  const taggedSpaceFacet = useTaggedSpaceFacet(claimsTagId, taggedFilters, taggedEnabled && !taggedScopePending);

  // The ids on screen, for the one geo-chat lookup this tab still makes.
  const taggedClaimIds = React.useMemo(
    () => taggedCatalog.map(claim => claim.entity.id).filter(validateEntityId),
    [taggedCatalog]
  );

  // No index query here any more (GEO-2771). All claims is the Debate tag, which the graph answers
  // whole, so there is nothing left to page — and with it goes `rematch_session_id`, whose only job
  // was making the endpoint's own exclusions and facets agree with rows it no longer supplies.
  //
  // Dropping that exclusion is deliberate rather than a casualty: `excludedClaimIds` below has
  // always removed the same claims client-side, from the three sources the endpoint never saw.
  // It now covers all four.

  // What geo-chat knows about this session's claims — readiness, the shared-preference and
  // rejection flags, and which ids the session excludes. One batch for the opponent's claims, one
  // for the curated ones; the session's own id-less list covers anything both have answered.
  const opponentClaimsQuery = useDebateRematchClaimsForIds(sessionId, opponentClaimIds);
  const viewerClaimsQuery = useDebateRematchClaimsForIds(sessionId, viewerClaimIds);
  const curatedClaimsQuery = useDebateRematchClaimsForIds(sessionId, recommendedClaimIds);
  const taggedClaimsQuery = useDebateRematchClaimsForIds(sessionId, taggedClaimIds);

  // The warm-up is over when every query behind the tab has answered, whatever it answered.
  //
  // `taggedClaimsQuery` included, and that is the whole reason this sits down here rather than
  // beside the catalog. It is keyed on ids the catalog produces, so it has not started when the
  // catalog lands — and marking the warm-up done at that moment turns the tag source off on the
  // opponent's tab, which masks the catalog, empties `taggedClaimIds` and disables this query
  // before it ever runs. The click on Explore would then still wait for the last hop, which is the
  // one the warm-up exists to hide.
  //
  // `isLoading` rather than the facets' `settled`, so a failure ends the warm-up too: react-query
  // drops `isLoading` on error, where `settled` stays false and would leave these enabled for the
  // whole session.
  //
  // Spent once per session and never unspent within it: a viewer who has opened Explore has the
  // cache this exists to fill, and one who has not is on a tab that reads none of it.
  //
  // What it warms is the *unfiltered* key, which is the key Explore opens on: it has no default
  // selection since GEO-3223, when the membership default that used to re-key it on arrival went.
  // So the click lands on rows rather than on a skeleton.
  React.useEffect(() => {
    if (browseWarmed || !taggedEnabled || taggedScopePending) return;
    if (taggedCatalogLoading || taggedTopicFacet.isLoading || taggedSpaceFacet.isLoading) return;
    if (taggedClaimsQuery.isLoading) return;
    setWarmedSessionId(sessionId);
  }, [
    browseWarmed,
    sessionId,
    taggedCatalogLoading,
    taggedClaimsQuery.isLoading,
    taggedEnabled,
    taggedScopePending,
    taggedSpaceFacet.isLoading,
    taggedTopicFacet.isLoading,
  ]);

  // A claim's sides, from the graph. The shape the rest of the page was already drawing.
  const sidesOf = React.useCallback(
    (claimId: string, claimSpaceId: string): DebateRematchClaimPosition[] =>
      participantSidesOn(positions.byClaim, claimId, claimSpaceId, participants).map(side => ({
        user_id: side.participant.user_id,
        position: side.position,
        position_label: side.position === null ? null : responsePositionLabel(side.position),
      })),
    [participants, positions.byClaim]
  );

  // A held list preserves its rows through metadata refetches, but its participant sides can be
  // stale. Match membership and card controls must read the same current positions.
  const withCurrentPositions = React.useCallback(
    (claim: DebateRematchClaim): DebateRematchClaim => ({
      ...claim,
      participants: sidesOf(claim.claim.claim_entity_id, claim.claim.space_id),
    }),
    [sidesOf]
  );

  /**
   * Every geo-chat rematch-claim lookup on this page, in one list.
   *
   * Three aggregates below are built from "all of them", and each used to spell that out for
   * itself. Adding a sixth source meant remembering three places, and the Related tab arrived
   * missing from all three: its rows lost `recently_rejected`, `previously_debated`, shared
   * preference and readiness, and the claims this session excludes were not excluded from it.
   * Enumerated once so a seventh source cannot be half-wired the same way.
   */
  const rematchClaimLookups = React.useMemo(
    () => [
      savedClaimsQuery.data,
      opponentClaimsQuery.data,
      viewerClaimsQuery.data,
      curatedClaimsQuery.data,
      taggedClaimsQuery.data,
      relatedClaimsQuery.data,
      debateRowsQuery.data,
      todaysClaimsQuery.data,
      lobbyClaimsQuery.data,
    ],
    [
      savedClaimsQuery.data,
      opponentClaimsQuery.data,
      viewerClaimsQuery.data,
      curatedClaimsQuery.data,
      taggedClaimsQuery.data,
      relatedClaimsQuery.data,
      debateRowsQuery.data,
      todaysClaimsQuery.data,
      lobbyClaimsQuery.data,
    ]
  );

  /**
   * Keyed canonically, and read through {@link isClaimExcluded}.
   *
   * These ids come from geo-chat, which spells them as UUIDs; every caller tests them against a
   * graph entity id, which is bare hex. A raw `has` across that boundary is always false.
   *
   * geo-chat alone decides whether the source debate's claim is excluded: only when that debate
   * counts as debated (GEO-3504), so a debate the pair abandoned leaves its claim on offer.
   */
  const excludedClaimIds = React.useMemo(
    () =>
      new Set(rematchClaimLookups.flatMap(data => (data?.excluded_claim_ids ?? []).map(claimId => normId(claimId)))),
    [rematchClaimLookups]
  );

  /** Whether this session excludes a claim, whichever spelling of its id the caller holds. */
  const isClaimExcluded = React.useCallback(
    (claimEntityId: string) => excludedClaimIds.has(normId(claimEntityId)),
    [excludedClaimIds]
  );

  // A claim either side recently rejected stays listed with its request disabled, as geo-chat's
  // own rows flag it; the hub's index knows nothing of this session, so its rows read the list.
  const recentlyRejectedClaimIds = React.useMemo(
    // Canonical for the same reason as the exclusions above: geo-chat's spelling, read against a
    // graph entity id.
    () => new Set((session?.recently_rejected_claim_ids ?? []).map(claimId => normId(claimId))),
    [session?.recently_rejected_claim_ids]
  );
  const hasSession = session !== null;

  // Whether geo-chat's rows carry readiness at all. When they do, a claim its settled batch has no
  // row for has no readiness row either: not ready is the truth, not a guess to send per space.
  // A backend that predates readiness on these rows leaves every claim to the per-space lookup.
  const sessionCarriesReadiness = React.useMemo(() => {
    const rows = rematchClaimLookups.flatMap(data => data?.claims ?? []);
    return rows.length === 0 || rows[0]!.viewer_debate_ready !== undefined;
  }, [rematchClaimLookups]);

  // geo-chat's row for a claim, where it has one. It carries the session flags and readiness; the
  // sides on it are replaced by the graph's below, which is what the card draws.
  //
  // That replacement used to be justified as the graph being "fresher by a notification round
  // trip". It is not, and has not been since #2348: geo-chat learns a position the moment the write
  // starts, while the graph waits on `web.write.entity_response` (p50 9.9s). The sides are still
  // drawn from the graph — that is the shape the page draws, and both agree in the end — but the
  // *gate* is measured against geo-chat below, because geo-chat is what rejects an early request.
  /**
   * Keyed canonically, and read through {@link sessionRowFor}.
   *
   * The keys are geo-chat's `claim_entity_id` and every lookup is a graph entity id, so a raw `get`
   * across that boundary answers "no row" for a claim geo-chat does have one for — and "no row" is
   * not visible as a failure. It reads as a claim with no session history: no recently-rejected
   * flag, no previously-debated flag, no shared preference, and readiness defaulting to false,
   * which disables the request button and says nothing about why.
   */
  const sessionRowsByClaimId = React.useMemo(
    () =>
      new Map(
        rematchClaimLookups
          .flatMap(data => data?.claims ?? [])
          .map(claim => [normId(claim.claim.claim_entity_id), claim] as const)
      ),
    [rematchClaimLookups]
  );

  /** geo-chat's row for a claim, whichever spelling of its id the caller holds. */
  const sessionRowFor = React.useCallback(
    (claimEntityId: string) => sessionRowsByClaimId.get(normId(claimEntityId)),
    [sessionRowsByClaimId]
  );

  /**
   * The claims geo-chat says this pair have already debated together (GEO-3120), from every lookup
   * on the page, keyed canonically. Read through `isPairDebated` below.
   */
  const pairDebatedClaimIds = React.useMemo(
    () =>
      new Set(
        rematchClaimLookups
          .flatMap(data => data?.claims ?? [])
          .filter(claim => claim.previously_debated)
          .map(claim => normId(claim.claim.claim_entity_id))
      ),
    [rematchClaimLookups]
  );

  /**
   * geo-chat's own copy of the viewer's position, per claim, kept out of the assembly below so it
   * survives being overwritten by the graph's sides (GEO-2808).
   *
   * Present-but-no-entry is recorded as `null`: geo-chat has a row and holds no position for this
   * viewer, which is an answer. A claim with no row at all reads as `undefined` — not an answer.
   * `debateRequestGate` blocks on both and only distinguishes them so a missing row cannot read as
   * a deliberate absence.
   *
   * Carries the row's space, and the reader matches on it. Responses are space-scoped, and the
   * assembly below already discards a row recorded in a space other than the one a card is being
   * drawn under — so keying this on the claim alone fed that discarded row's position into the
   * card's gate anyway, and could open a request geo-chat scopes elsewhere and rejects.
   */
  const chatPositionByClaimId = React.useMemo(() => {
    const byClaim = new Map<string, { spaceId: string; position: boolean | null }>();
    // Every source is a rematch row since #2351 moved paging server-side. This used to also read
    // `viewer_response` off the hub's paged index, which that change removed.
    for (const row of sessionRowsByClaimId.values()) {
      // `viewer_position` in preference to the viewer's `participants` entry. The latter carries
      // only what a live knowledge-graph resolution returned, and that resolve sits behind a
      // timeout on geo-chat's side — when it lapses every `participants` position comes back null,
      // which this gate reads as "no position held" and uses to disable every Request button on
      // the page, for everyone, saying nothing. `viewer_position` falls back to the readiness row
      // geo-chat already holds, so a slow graph costs accuracy at the margin instead of the
      // whole page.
      //
      // Checked against `undefined` rather than with `??`, because `null` is a real answer here —
      // geo-chat has a row and the viewer holds no position — and only `undefined` means a backend
      // that predates the field. Collapsing the two would make an old backend look like a
      // deliberate absence.
      const viewerParticipant = row.participants.find(side => side.user_id === currentUserId);
      // Canonical, as every id-keyed structure on this page is: these keys are geo-chat's and the
      // reader below is handed whichever spelling the row it is drawing carries.
      byClaim.set(normId(row.claim.claim_entity_id), {
        spaceId: row.claim.space_id,
        position: row.viewer_position !== undefined ? row.viewer_position : (viewerParticipant?.position ?? null),
      });
    }
    return byClaim;
  }, [currentUserId, sessionRowsByClaimId]);

  /** geo-chat's position for this claim *in this space*, or `undefined` when it has no such row. */
  const chatPositionFor = React.useCallback(
    (claimEntityId: string, spaceId: string): boolean | null | undefined => {
      const recorded = chatPositionByClaimId.get(normId(claimEntityId));
      if (!recorded || !idEquals(recorded.spaceId, spaceId)) return undefined;
      return recorded.position;
    },
    [chatPositionByClaimId]
  );

  // A debate is published into the claim's home space by the acceptor, and a personal space grants
  // editor rights to its owner alone — so a claim living in one can never carry a published debate
  // (see `isDebatePublishableSpace`). Every list is narrowed by this, unlike the viewer-specific
  // allowlist above: it is a property of the claim, so both debaters see the same answer, and
  // offering such a claim spends a debate on a result that quietly evaporates.
  //
  // Every space a claim is named in is looked up, not just the one that currently wins the ranking,
  // because which one wins is the next decision and it needs the types to make it.
  //
  // Plus every space the tagged facet offers, which is not the same set and stopped being a subset
  // when GEO-2798 paged the tag. The rows are one page; the facet counts the whole tag — so a space
  // whose only tagged claim is on a later page reaches the *menu* without ever reaching this
  // lookup, and an unresolved type reads as publishable. The menu would then offer a personal
  // space, which is the one thing this gate exists to exclude, and the one-shot default would be
  // spent on it and pruned once its page finally arrived. Asking about the ids the menu is built
  // from is what makes "settled" mean settled; the tag spans a handful of spaces, so it is cheap.
  /**
   * Every claim entity any list on this page draws from, in one place.
   *
   * Both aggregates below are "all of them", and both used to spell it out separately — so the
   * Related tab arrived in neither. That cost more than a missing label: an entity absent from the
   * space lookup never has its space *type* resolved, and an unresolved type deliberately reads as
   * publishable, so a personal space reachable only through Related would have passed the one gate
   * that exists to exclude it.
   */
  const catalogEntities = React.useMemo(
    () => [
      ...opponentEntitiesQuery.entities,
      ...viewerEntitiesQuery.entities,
      ...recommendedEntities,
      ...relatedEntitiesByIdQuery.entities,
      ...debateEntitiesQuery.entities,
      ...taggedCatalog.map(claim => claim.entity),
      ...todaysAgendasQuery.claimEntities,
      ...lobbyEntitiesQuery.entities,
    ],
    [
      opponentEntitiesQuery.entities,
      viewerEntitiesQuery.entities,
      recommendedEntities,
      relatedEntitiesByIdQuery.entities,
      debateEntitiesQuery.entities,
      taggedCatalog,
      todaysAgendasQuery.claimEntities,
      lobbyEntitiesQuery.entities,
    ]
  );

  const candidateSpaceIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const entity of catalogEntities) {
      for (const spaceId of claimCandidateSpaceIds(entity)) ids.add(spaceId);
    }
    for (const space of taggedSpaceFacet.spaces) ids.add(space.id);
    // An agenda's space is where its claims are offered first, so it has to be judged too.
    for (const spaceId of todaysSpaceIds) ids.add(spaceId);
    return [...ids];
  }, [catalogEntities, taggedSpaceFacet.spaces, todaysSpaceIds]);
  /**
   * `publishabilityPending`: whether {@link canPublishDebateIn} can be trusted yet.
   *
   * An unresolved type reads as publishable — deliberately, so a slow lookup doesn't empty the
   * picker — so while this is true the predicate admits spaces it will go on to reject, a personal
   * space among them. `useSpacesByIds` reports loading while any candidate id is unresolved.
   *
   * Named here rather than at the reader, because this is the lookup that decides it. The picker
   * has a second `useSpacesByIds` for the allowlist, whose pending state `scope.pending` carries;
   * they are different questions about different ids and neither covers the other.
   */
  const { canPublishDebateIn, typesPending: publishabilityPending } = useCanPublishDebateIn(candidateSpaceIds);

  /**
   * GEO-3489. The agendas that count: those in a space that can carry a published debate, as
   * GEO-3488 ranks them. Anyone can publish the type, so an agenda anywhere else would put its own
   * headings over real claims in front of every pair — and, counted before the rest, it could move a
   * claim's listing date, take its place in Earlier this week, or reset the day sections are
   * remembered for. Empty until both publishability lookups have answered.
   *
   * Held once they have: `publishabilityPending` covers every tab's spaces, and the other tabs' arrive
   * after this one has landed. Without the hold, each of those lookups emptied the tab, reset its
   * sections to their defaults and read as it settling all over again.
   */
  const publishabilityUnknown = publishabilityPending || publishableSpacesLoading;
  // Judged only once there is something to judge: an empty or cached candidate set answers before
  // the agendas arrive, and holding that answer would wave through the agendas' spaces unlooked-at
  // (an unresolved space reads as publishable).
  const todaysScopeJudged = useLastSettled(
    !publishabilityUnknown,
    publishabilityUnknown || todaysAgendasQuery.isLoading,
    sessionId
  );
  const todaysScopePending = !todaysScopeJudged;
  const todaysAgendas = React.useMemo(
    () => (todaysScopePending ? NO_AGENDAS : todaysAgendasQuery.agendasIn(canPublishDebateIn)),
    [canPublishDebateIn, todaysAgendasQuery, todaysScopePending]
  );
  // Asked once the agendas that count are known: the claims resolve in batches, and each partial
  // list would be another request for counts nobody reads.
  const todaysCountAsks = React.useMemo(
    () =>
      todaysAgendasQuery.isLoading || todaysScopePending
        ? []
        : [...todaysAgendas.listedAtByClaim].map(([claimId, listedAt]) => ({ claimId, since: listedAt })),
    [todaysAgendas.listedAtByClaim, todaysAgendasQuery.isLoading, todaysScopePending]
  );
  const todaysDebateCounts = useClaimDebateCounts(todaysCountAsks, todaysCountAsks.length > 0);
  /**
   * The counts the tab opened with, held for the session. They decide which older claims appear
   * under Earlier this week as well as the order, and anything that invalidates the `debates` root —
   * the gateway's reconnect, a request sent — refetches them; a fresh answer would take a claim out
   * from under the reader. A claim that joins the agendas later has no count here, and lists as
   * undebated.
   */
  const todaysCountsRef = React.useRef<{ sessionId: string; byClaimId: Map<string, number> } | null>(null);
  if (todaysDebateCounts.byClaimId && todaysCountsRef.current?.sessionId !== sessionId) {
    todaysCountsRef.current = { sessionId, byClaimId: todaysDebateCounts.byClaimId };
  }
  const todaysCountsByClaim =
    todaysCountsRef.current?.sessionId === sessionId ? todaysCountsRef.current.byClaimId : todaysDebateCounts.byClaimId;
  const todaysAgendaSpaceIds = React.useMemo(
    () => todaysAgendas.spaces.map(space => space.spaceId),
    [todaysAgendas.spaces]
  );
  const todaysMembership = useDebatersSpaceMembership(
    todaysAgendaSpaceIds,
    participantSpaceIds,
    todaysAgendaSpaceIds.length > 0
  );

  /**
   * A picker row from a graph entity, with geo-chat's session row layered on when it has one.
   *
   * `preferredSpaceId` overrides the space ranking where the caller already knows which space the
   * claim belongs to it in. Featured passes the space its tag was written in: the ranking picks the
   * highest-ranked space the claim is *named* in, which knows nothing of the viewer's allowlist, so
   * without this a claim featured in an allowed space could be drawn — and its debate requested — in
   * a disallowed one that happens to outrank it. Ignored when a debate could never be published
   * there, since that is the one thing the ranking does already screen for.
   */
  const rowFromEntity = React.useCallback(
    (entity: ClaimPickerEntity, preferredSpaceId?: string): DebateRematchClaim | null => {
      const preferred = preferredSpaceId && canPublishDebateIn(preferredSpaceId) ? preferredSpaceId : null;
      const homeSpaceId = preferred ?? claimHomeSpaceId(entity, canPublishDebateIn);
      if (!entity.name || !homeSpaceId) return null;

      // A session row names its own space, and this map is keyed on the claim alone — geo-chat
      // answers per session rather than per space, so a claim tagged in two spaces comes back once,
      // under whichever space it was recorded in.
      //
      // Where the caller has already chosen a space, that is the answer: the tagged list is scoped
      // to claims tagged *in* the picked space, so taking a row recorded in another one drew an
      // A-space card under a B-space filter, and a debate requested from it would publish into A.
      // A row for a different space describes a different card, so it is treated as no row at all —
      // the same path a claim geo-chat has never seen already takes. The other three sources pass
      // no preference and are unchanged: there the row's space is the authoritative one.
      const recordedRow = sessionRowFor(entity.id);
      const sessionRow =
        preferred && recordedRow && !idEquals(recordedRow.claim.space_id, preferred) ? undefined : recordedRow;
      const responseKind = resolveClaimResponseKind();
      return {
        /**
         * Left in whichever spelling its source used, deliberately.
         *
         * A row geo-chat supplied carries its hyphenated UUIDs; one built from the entity carries
         * the graph's bare hex. Canonicalizing here would give the page one spelling — and would
         * also change what goes back *out*: this object is the payload for the debate request, the
         * side panel and the readiness lookup, and geo-chat would stop receiving the ids it handed
         * over. So the normalization lives at each join instead, on both sides, where it cannot
         * change anything but the matching.
         */
        claim: sessionRow?.claim ?? {
          id: entity.id,
          space_id: homeSpaceId,
          claim_entity_id: entity.id,
          claim: entity.name,
          description: entity.description,
        },
        response_kind: responseKind,
        participants: sidesOf(entity.id, sessionRow?.claim.space_id ?? homeSpaceId),
        shared_preference: sessionRow?.shared_preference ?? false,
        // Session first (GEO-4007): a restore reaches the session by push before a batch refetches,
        // and a row fetched before it must not hold "Recently rejected" up.
        recently_rejected: hasSession
          ? recentlyRejectedClaimIds.has(normId(entity.id))
          : (sessionRow?.recently_rejected ?? false),
        previously_debated: sessionRow?.previously_debated ?? false,
        // These rows only list once their geo-chat batch has settled (see `sessionCarriesReadiness`).
        viewer_debate_ready: sessionRow ? sessionRow.viewer_debate_ready : sessionCarriesReadiness ? false : undefined,
        readiness_disabled_reason: sessionRow ? sessionRow.readiness_disabled_reason : null,
      };
    },
    [canPublishDebateIn, hasSession, recentlyRejectedClaimIds, sessionCarriesReadiness, sessionRowFor, sidesOf]
  );

  // Topics live on the KG claim entity, so resolve them here to label each card and drive the
  // "Any topic" filter. A claim can carry several topics.
  //
  // Every row's, from graph entities alone. geo-chat sends its rows back with `topics: []`, so
  // folding those in never added anything — the topics have to come from the entity or not at all,
  // which is why the saved claims are hydrated above rather than trusted to carry their own, and
  // why reading that empty array the other way round emptied the list in GEO-2714.
  const topicsByClaimId = React.useMemo(() => claimTopicsById(catalogEntities), [catalogEntities]);

  /**
   * Whether a claim survives the topic filter.
   *
   * Every row on this page is now a Knowledge Graph entity — the tagged lists, the curated one and
   * the opponent's — so the client is the only thing that can filter any of them, and its answer is
   * the whole answer.
   *
   * It used to defer to the index for the rows the index supplied, which needed a gate on which
   * list was showing: that query ran on every tab, so its answer would otherwise vouch for graph
   * rows under the *previous* topic selection, and a claim the viewer had just filtered away stayed
   * up until a background request nothing on screen depended on came back. With no paged source
   * there is nothing to defer to and nothing to gate.
   */
  const carriesPickedTopics = React.useCallback(
    // Scoped to the space the card is drawn under: topics are assigned per space, so a topic the
    // claim carries somewhere else is not one it carries here.
    (claimEntityId: string, spaceId: string) =>
      carriesEveryTopic(topicsFor(topicsByClaimId, claimEntityId, spaceId), topicIds),
    [topicIds, topicsByClaimId]
  );

  /** A row's topics, as assigned in the space its card is drawn under. */
  const topicsOfRow = React.useCallback(
    (claim: DebateRematchClaim) => topicsFor(topicsByClaimId, claim.claim.claim_entity_id, claim.claim.space_id) ?? [],
    [topicsByClaimId]
  );
  /** The topics these rows carry, each counted once per row: a topic menu's options. */
  const countRowTopics = React.useCallback(
    (rows: DebateRematchClaim[]) =>
      countBy(rows.flatMap(claim => topicsOfRow(claim).map(topic => ({ id: topic.id, name: topic.name })))),
    [topicsOfRow]
  );
  /** The topics on a row whose names the search text matches — the search's other way in (GEO-3223). */
  const searchTopicsOn = React.useCallback(
    (claim: DebateRematchClaim) =>
      debouncedSearch ? topicsOfRow(claim).filter(topic => topicNameMatches(topic.name, debouncedSearch)) : [],
    [debouncedSearch, topicsOfRow]
  );

  /**
   * Whether the pair have debated this claim against each other before, on any day (GEO-3120).
   *
   * geo-chat's `previously_debated` is the only source: true exactly when these two people have a
   * finished debate on the claim together. It arrives on the same rows each list already waits
   * for, so there is nothing extra to hold a list on. A backend that predates it sends `false`
   * everywhere, and every list reads as it did before.
   *
   * Read off every lookup by claim id as well as off the row itself, because the flag is about the
   * pair and the claim, not the space: `rowFromEntity` drops a session row recorded in a space
   * other than the one a card is drawn under, and the flag would go with it.
   */
  const isPairDebated = React.useCallback(
    (claim: DebateRematchClaim) =>
      claim.previously_debated || pairDebatedClaimIds.has(normId(claim.claim.claim_entity_id)),
    [pairDebatedClaimIds]
  );

  // The opponent is whichever participant isn't the local user; with no local user there is none.
  const opponentPositionOf = React.useCallback(
    (claim: DebateRematchClaim) =>
      currentUserId === null
        ? null
        : (claim.participants.find(position => position.user_id !== currentUserId)?.position ?? null),
    [currentUserId]
  );

  const viewerPositionOf = React.useCallback(
    (claim: DebateRematchClaim) =>
      currentUserId === null
        ? null
        : (claim.participants.find(position => position.user_id === currentUserId)?.position ?? null),
    [currentUserId]
  );

  /**
   * A match (GEO-2861, a tab of its own since GEO-3148): both of you hold a side, and they are
   * opposite ones — the claims a rematch can be requested on right now.
   *
   * A client-side predicate, unlike the hub's, because there is no matches endpoint here. Both sides
   * are already in hand from the session's own rows, so this asks the same question of them rather
   * than approximating it.
   */
  const isRematchable = React.useCallback(
    (claim: DebateRematchClaim) => {
      const current = withCurrentPositions(claim);
      const mine = viewerPositionOf(current);
      const theirs = opponentPositionOf(current);

      return mine !== null && theirs !== null && mine !== theirs;
    },
    [opponentPositionOf, viewerPositionOf, withCurrentPositions]
  );

  // The opponent's tab: every claim they hold a side on, matches then most debatable first. Held
  // until the session's exclusions are in, so nothing lists and then vanishes. Not narrowed by the
  // space allowlist — see it above.
  /**
   * One participant's positions as picker rows, shared-preference first. The caller orders these
   * again by opposed sides and debatability, so shared preference is what breaks its ties.
   *
   * The opponent's tab and Explore's "My positions" are the same list asked about two people, so
   * they are the same code asked about two people: `holdsSide` is the whole of the difference.
   *
   * It tests the *row's* sides rather than trusting the ids, and that is not belt-and-braces. The
   * ids come from the graph, so the claim is certainly answered — but a response recorded in a
   * space other than the one the card is drawn under is dropped by `participantSidesOn`, and such a
   * row would list here with nobody's position on it.
   */
  const participantClaimRows = React.useCallback(
    (claimIds: string[], entities: ClaimPickerEntity[], holdsSide: (userId: string) => boolean) => {
      const entitiesById = new Map(entities.map(entity => [entity.id, entity]));
      const rows: DebateRematchClaim[] = [];
      for (const claimId of claimIds) {
        if (isClaimExcluded(claimId)) continue;
        // GEO-3733: only claims an agenda lists (always true with the switch off).
        if (!agendaFilter.has(claimId)) continue;
        const entity = entitiesById.get(claimId);
        const row = entity ? rowFromEntity(entity) : null;
        if (row && row.participants.some(side => holdsSide(side.user_id) && side.position !== null)) rows.push(row);
      }
      return rows
        .filter(row => canPublishDebateIn(row.claim.space_id))
        .sort((a, b) => Number(b.shared_preference) - Number(a.shared_preference));
    },
    [agendaFilter, canPublishDebateIn, isClaimExcluded, rowFromEntity]
  );

  // The agendas are part of settling: a list drawn before them would be unfiltered, and the hold
  // below keeps the first list it is shown.
  const opponentRowsSettling =
    viewerIdentityUnresolved || opponentClaimsQuery.isLoading || opponentEntitiesQuery.isLoading || agendaFilterPending;
  const opponentRows = React.useMemo(
    () =>
      opponentRowsSettling
        ? []
        : participantClaimRows(opponentClaimIds, opponentEntitiesQuery.entities, userId => userId !== currentUserId),
    [currentUserId, opponentClaimIds, opponentRowsSettling, opponentEntitiesQuery.entities, participantClaimRows]
  );
  // Claims the two of you hold opposite sides on first, then the most debatable for the opponent
  // (GEO-3527): the claims they hold against the crowd, and the ones people are split on. The counts
  // are part of settling, because the hold below keeps whatever order it is first shown — a list
  // drawn before them would keep its old order for good.
  const opponentClaimsSettling = opponentRowsSettling || opponentCounts.isLoading;
  const opponentClaimsNow = React.useMemo(
    () =>
      opponentClaimsSettling
        ? []
        : orderByDebatability(
            opponentRows,
            row => rowDebatability(row, opponentPositionOf(row), opponentCounts.counts),
            isRematchable
          ),
    [isRematchable, opponentClaimsSettling, opponentCounts.counts, opponentPositionOf, opponentRows]
  );
  // A new response from the opponent adds an id, and the lookups keyed on the id list start over.
  // The list they were drawn from is still right for every claim already on it, so it stays up
  // until the new one lands rather than dropping to nothing in between.
  const opponentClaimsHeld = useLastSettled(opponentClaimsNow, opponentClaimsSettling, sessionId);
  // The sort above is a load-time arrangement, not a live one (GEO-2698). `shared_preference` is
  // read off the session row, so taking a side on a claim the opponent has already answered flips
  // it — and re-sorting sent the row the viewer had just acted on to the top, carrying the rest of
  // the list with it. Held so that arrangement survives the viewer acting on it; a claim the
  // opponent answers next is new rather than moved, and still lands where the sort puts it. Keyed
  // on the session, so reopening the flow arranges it afresh.
  //
  // Applied after `useLastSettled` rather than before it: the hold remembers the rows it has been
  // shown, and `opponentClaimsNow` empties on every refetch. Stabilising that would hand it an
  // empty list mid-flight and lose the order at the moment it is needed.
  const opponentClaimsListed = useStableListOrder(opponentClaimsHeld, claimRowKey, sessionId);
  const opponentClaimsSplit = React.useMemo(
    () => splitByDebated(opponentClaimsListed, isPairDebated),
    [opponentClaimsListed, isPairDebated]
  );
  const opponentClaims = opponentClaimsSplit.fresh;

  // My positions: the same list asked about the viewer. Not narrowed by the space allowlist either,
  // and for the same reason — a debater's own claims live in their personal space, which nobody
  // else has joined.
  //
  // `positions.isLoading` is part of the settling state rather than only the two lookups below it.
  // Those are keyed on ids that come *from* positions, so while positions is in flight the id list
  // is empty, they are disabled rather than loading, and nothing here would report as pending.
  const viewerRowsSettling =
    viewerIdentityUnresolved ||
    positions.isLoading ||
    viewerEntitiesQuery.isLoading ||
    viewerClaimsQuery.isLoading ||
    agendaFilterPending;
  const viewerRows = React.useMemo(
    () =>
      viewerRowsSettling
        ? []
        : participantClaimRows(viewerClaimIds, viewerEntitiesQuery.entities, userId => userId === currentUserId),
    [currentUserId, participantClaimRows, viewerClaimIds, viewerRowsSettling, viewerEntitiesQuery.entities]
  );
  // Ordered the same way, about the viewer: their own claims against the crowd, and the split ones.
  const viewerClaimsSettling = viewerRowsSettling || viewerCounts.isLoading;
  const viewerClaimsNow = React.useMemo(
    () =>
      viewerClaimsSettling
        ? []
        : orderByDebatability(viewerRows, row => rowDebatability(row, viewerPositionOf(row), viewerCounts.counts)),
    [viewerClaimsSettling, viewerCounts.counts, viewerPositionOf, viewerRows]
  );
  const viewerClaimsHeld = useLastSettled(viewerClaimsNow, viewerClaimsSettling, sessionId);
  // Held against the viewer's own acting on it, exactly as the opponent's list is: taking a side
  // flips `shared_preference`, and re-sorting would send the row they just acted on to the top and
  // carry the rest of the list with it.
  const viewerClaimsListed = useStableListOrder(viewerClaimsHeld, claimRowKey, sessionId);
  const viewerClaimsSplit = React.useMemo(
    () => splitByDebated(viewerClaimsListed, isPairDebated),
    [viewerClaimsListed, isPairDebated]
  );
  const viewerClaims = viewerClaimsSplit.fresh;

  // The curated tab, in the curator's order. Held the same way, and likewise not narrowed by the
  // space allowlist.
  const curatedClaimsSettling = curatedClaimsQuery.isLoading;
  const curatedClaimsNow = React.useMemo(
    () =>
      curatedClaimsSettling
        ? []
        : recommendedClaimIds.flatMap(claimId => {
            if (isClaimExcluded(claimId)) return [];
            const entity = recommendedEntities.find(candidate => candidate.id === claimId);
            const row = entity ? rowFromEntity(entity) : null;
            return row && canPublishDebateIn(row.claim.space_id) ? [row] : [];
          }),
    [
      canPublishDebateIn,
      curatedClaimsSettling,
      isClaimExcluded,
      recommendedClaimIds,
      recommendedEntities,
      rowFromEntity,
    ]
  );
  const curatedClaimsListed = useLastSettled(curatedClaimsNow, curatedClaimsSettling, sessionId);
  const curatedClaimsSplit = React.useMemo(
    () => splitByDebated(curatedClaimsListed, isPairDebated),
    [curatedClaimsListed, isPairDebated]
  );
  const curatedClaims = curatedClaimsSplit.fresh;

  /**
   * The Related tab's rows, built exactly as the curated list is: the same projection, the same
   * session flags, the same two gates. Only the ids differ.
   *
   * Held while its lookups settle so a refetch does not blank a list that is still right.
   *
   * Only once discovery has found something to draw. The row waits below are about *these* rows, and
   * `publishabilityPending` is not even this tab's own lookup — it covers every catalog source — so
   * ungated it let another tab's space lookup hold this one's slot open on a session that had no
   * related claims at all, which is a phantom tab arrived at from the other end. `relatedPending`
   * stays unconditional: it is discovery itself, and its whole job is the window before there are
   * ids to count.
   *
   * `publishabilityPending` is here and on none of the other lists, which is a deliberate asymmetry
   * rather than an oversight. An unresolved space type reads as publishable — fail-open, so a slow
   * lookup does not empty a list — and every other tab accepts that, because a viewer reaches those
   * by choosing them and a row that proves unpublishable simply goes. This is the tab the pair are
   * *dropped* onto: they are looking at it before they chose anything, so the window where a row is
   * drawn actionable and turns out to be in a personal space is a window where a debate can be
   * requested that could never be published. Related is also the tab most likely to open that
   * window, since it can be the only source naming the debated claim's space.
   *
   * It costs a held slot rather than a blank one — the reservation below already covers settling —
   * so the price is rows arriving with the space types instead of before them.
   */
  const relatedRowsPending =
    relatedClaimIds.length > 0 &&
    (publishabilityPending || relatedEntitiesByIdQuery.isLoading || relatedClaimsQuery.isLoading);
  const relatedClaimsSettling = sessionQuery.isLoading || relatedPending || relatedRowsPending;
  const relatedClaimsNow = React.useMemo(
    () =>
      relatedClaimsSettling
        ? []
        : relatedClaimIds.flatMap(claimId => {
            if (isClaimExcluded(claimId)) return [];
            const entity = relatedEntitiesByIdQuery.entities.find(candidate => idEquals(candidate.id, claimId));
            // The debated claim's own space, not the claim's ranking: the clause found this neighbour
            // on a topic and a tag assigned *there*, so drawing it anywhere else would offer it on
            // something that is not true where the debate would be published.
            //
            // A preference is all `rowFromEntity` takes, though — it falls back to the claim's own
            // ranking when the preferred space cannot carry a debate — and for this list a fallback
            // is not a lesser answer, it is a wrong one: the topic and tag predicates were satisfied
            // in the source space, and nothing was asked about any other. So the space is required
            // rather than preferred, and a row that came back drawn somewhere else is dropped.
            const row = entity ? rowFromEntity(entity, relatedSourceSpaceId ?? undefined) : null;
            if (!row || relatedSourceSpaceId === null) return [];
            return idEquals(row.claim.space_id, relatedSourceSpaceId) && canPublishDebateIn(row.claim.space_id)
              ? [row]
              : [];
          }),
    [
      canPublishDebateIn,
      isClaimExcluded,
      relatedClaimIds,
      relatedClaimsSettling,
      relatedEntitiesByIdQuery.entities,
      relatedSourceSpaceId,
      rowFromEntity,
    ]
  );
  const relatedClaimsListed = useLastSettled(relatedClaimsNow, relatedClaimsSettling, sessionId);
  const relatedClaimsSplit = React.useMemo(
    () => splitByDebated(relatedClaimsListed, isPairDebated),
    [relatedClaimsListed, isPairDebated]
  );
  const relatedClaims = relatedClaimsSplit.fresh;

  /**
   * GEO-3995. "From the lobby" as rows: the highlights in the hosts' order, never re-sorted, each in
   * the space it was highlighted in. The same projection and gates as Related, and no agenda: the
   * hosts chose these. A reorder or a new highlight arrives with the next poll and is drawn as the
   * hosts left it; the list holds while the new ids' rows are fetched.
   *
   * Publishability is waited on for the reason Related gives: the pair can be landed here.
   */
  const lobbyRowsPending =
    lobbyClaimIds.length > 0 && (publishabilityPending || lobbyEntitiesQuery.isLoading || lobbyClaimsQuery.isLoading);
  const lobbyClaimsSettling = lobbyDiscoveryPending || lobbyRowsPending;
  const lobbyClaimsNow = React.useMemo(
    () =>
      lobbyClaimsSettling
        ? []
        : lobbyClaimIds.flatMap(claimId => {
            if (isClaimExcluded(claimId)) return [];
            const entity = lobbyEntitiesQuery.entities.find(candidate => idEquals(candidate.id, claimId));
            const row = entity ? rowFromEntity(entity, lobbySpaceByClaim.get(claimId)) : null;
            return row && canPublishDebateIn(row.claim.space_id) ? [row] : [];
          }),
    [
      canPublishDebateIn,
      isClaimExcluded,
      lobbyClaimIds,
      lobbyClaimsSettling,
      lobbyEntitiesQuery.entities,
      lobbySpaceByClaim,
      rowFromEntity,
    ]
  );
  // Held through a failed graph read as well as a load: a host's new highlight re-keys the one batch
  // every highlight is read in, and its failure answers no entity for the claims already drawn. The
  // next highlight change asks again; with nothing held yet, the failure shows as the tab's error.
  const lobbyClaimsHold = useLastSettledState(
    lobbyClaimsNow,
    lobbyClaimsSettling || lobbyEntitiesQuery.error !== null,
    sessionId
  );
  const lobbyClaimsListed = lobbyClaimsHold.value;
  /**
   * The tab's one answer to "loading, failed, or showing what it holds". Before its first settle the
   * reads say (`lobbyClaimsSettling`, `lobbyRowsError`); after it, every host change re-keys the reads
   * behind the held list, and the strip, count, loading and error follow that list alone. Not
   * `lobbyClaimsListed.length === 0`, which also reads a list settled to nothing usable as a first load.
   * The landing is decided before anything is held and reads `lobbyClaimsSettling` itself.
   */
  const lobbyFirstLoad = !lobbyClaimsHold.settled;
  const lobbyTabPending = lobbyFirstLoad && lobbyClaimsSettling;
  // An error only once the first load has stopped: geo-chat's one-shot read can fail while the graph
  // read is still out, and the rows it would refine may yet draw.
  const lobbyTabError = lobbyFirstLoad && !lobbyClaimsSettling ? lobbyRowsError : null;
  const lobbyClaimsSplit = React.useMemo(
    () => splitByDebated(lobbyClaimsListed, isPairDebated),
    [lobbyClaimsListed, isPairDebated]
  );
  const lobbyClaims = lobbyClaimsSplit.fresh;
  /**
   * In the strip once the lobby has named claims and while their rows arrive, or failed to arrive;
   * gone with no lobby, a lobby with nothing highlighted, a closed one (`highlights: null`) and a
   * guest view that failed, which reads as "no lobby" rather than as an error.
   */
  const lobbyOffered =
    lobbyClaimsListed.length > 0 || (lobbyClaimIds.length > 0 && (lobbyTabPending || lobbyTabError !== null));

  /**
   * GEO-2870 phase 2. The "From this debate" list.
   *
   * A published claim is a picker row like any other — the same projection, session flags and
   * gates as Related, drawn in the debated claim's own space, since that is where the publisher puts
   * it. An unpublished one is left out until the graph has it (GEO-3312), and counted in
   * `debatePublishingCount` so the tab can say more are coming. Excluded and "Not interested"
   * claims are left out of both.
   */
  const debateSpaceId = sourceDebateQuery.data?.claim.space_id ?? null;
  const debateItemsSettling =
    sessionQuery.isLoading ||
    sourceDebateQuery.isLoading ||
    extractedClaimsQuery.isLoading ||
    notInterested.isLoading ||
    (debateClaimIds.length > 0 &&
      (debateEntitiesQuery.isLoading || debateRowsQuery.isLoading || publishabilityPending));
  /** The claims the tab may list, published or not: the session's exclusions and "Not interested" out. */
  const debateListShown = React.useMemo(
    () => debateList.filter(claim => !isClaimExcluded(claim.id) && !notInterestedIds.has(claim.id)),
    [debateList, isClaimExcluded, notInterestedIds]
  );
  const debateItemsNow = React.useMemo<FromThisDebateItem[]>(
    () =>
      debateItemsSettling
        ? []
        : debateListShown.flatMap((claim): FromThisDebateItem[] => {
            const entity = debateEntitiesById.get(claim.id);
            if (!entity || debateSpaceId === null) return [];
            const row = rowFromEntity(entity, debateSpaceId);
            if (!row || !idEquals(row.claim.space_id, debateSpaceId) || !canPublishDebateIn(row.claim.space_id)) {
              return [];
            }
            return [{ claim, row }];
          }),
    [canPublishDebateIn, debateEntitiesById, debateItemsSettling, debateListShown, debateSpaceId, rowFromEntity]
  );
  const debateItems = useLastSettled(debateItemsNow, debateItemsSettling, sessionId);
  const debateClaimsSplit = React.useMemo(
    () =>
      splitByDebated(
        debateItems.map(item => item.row),
        isPairDebated
      ),
    [debateItems, isPairDebated]
  );
  /**
   * Claims from the debate the graph does not have yet, which the tab leaves out until it does
   * (GEO-3312). Zero while the lookup is in flight: "not answered" is not "not published".
   */
  const debatePublishingCount = React.useMemo(
    () => (debateItemsSettling ? 0 : debateListShown.filter(claim => !debateEntitiesById.has(claim.id)).length),
    [debateEntitiesById, debateItemsSettling, debateListShown]
  );
  /** The turns the room ran, and the transcript's, which `groupFromThisDebateByRound` compares. */
  const debateRoomTurnCount = sourceDebateQuery.data?.turn_durations_ms?.length ?? 0;
  const debateExtractedTurnCount = extractedClaimsQuery.data?.payload?.turns?.length ?? 0;
  const debateRoundsNumberedOnly = isOpenRoundsFormatId(sourceDebateQuery.data?.turn_format_id);
  const debateClaims = debateClaimsSplit.fresh;
  const debateItemByClaimId = React.useMemo(
    () => new Map(debateItems.map(item => [item.claim.id, item.claim])),
    [debateItems]
  );
  /** Who said a claim, for its card's meta row: the turn's speaker, else that participant's own name. */
  const debateSpeakerOf = React.useCallback(
    (claim: FromThisDebateClaim) =>
      claim.speakerName ??
      participants.find(
        participant => claim.speakerSpaceId && idEquals(participant.profile_space_id, claim.speakerSpaceId)
      )?.display_name ??
      null,
    [participants]
  );

  /**
   * Whether the tab is offered — and so, below, whether it is where the pair land.
   *
   * Read off the finished rows rather than off what discovery found, because between the two sit
   * two gates that can empty the list: the claims this session excludes, and the ones whose space
   * cannot carry a published debate. Counting discovery's answer meant a single neighbour that
   * `excluded_claim_ids` removes still read as "has neighbours", and the pair landed on a tab whose
   * list was empty — the state this tab is meant to avoid, arrived at by the tab itself.
   *
   * Offered while the rows are still settling, too, which is the one place it deliberately gets
   * ahead of what is known, and is the lesser of two flickers. Withholding it until the count landed
   * meant the strip rendered without Related and the pair started on the opponent's positions, then
   * a moment later the tab appeared and moved them — on every rematch out of a debate, which is the
   * common case. Holding the slot costs a tab that goes away when a debated claim turns out to have
   * nothing left to argue, which is the rare one. Both are a reflow; only one happens most of the
   * time. And cheap to hold, because the room has usually answered it already — see
   * `useRelatedDebateClaims`.
   *
   * A discovery failure reads as "no related claims" rather than surfacing an error, the same way a
   * failed curator lookup leaves Recommended out of the Explore menu: this tab is an enhancement on
   * top of a picker that works without it, so a lookup nobody asked for should not put an error in
   * front of someone who came here to choose a claim.
   *
   * Tested here rather than left to the row count, because a failure does not reliably produce an
   * empty one: `useQueryEntities` falls back to matching rows already in the local store when its
   * fetch fails, so a failed discovery can still hand back claims — and the pair would be landed on
   * a tab built from whatever the store happened to hold. Only *discovery* failures. An error from
   * the row lookups below is a tab that exists and could not draw, which `tabError` reports where
   * the rows would be.
   */
  /**
   * A row lookup that failed is a tab that exists and could not draw, which is what `tabError`
   * reports where the rows would be. Without this the tab went instead: the rows are empty and
   * nothing is settling, so a cold failure looked exactly like "no neighbours" and the error was
   * never shown to anyone. Discovery having found ids is what separates the two.
   */
  const relatedRowsFailed = relatedClaimIds.length > 0 && relatedRowsError !== null;
  const relatedOffered =
    !AGENDA_ONLY_PICKER &&
    relatedDiscoveryError === null &&
    (relatedClaims.length > 0 || relatedClaimsSettling || relatedRowsFailed);

  // Featured, in the order the tag query ranked it. Built exactly as the curated list is — the
  // entities are the same projection and the rows carry the same session flags — and held the same
  // way while its lookups settle.
  //
  // Not merged into All claims the way the curated and opponent lists are. Those are rows the index
  // has not paged to yet and belong in a list of everything; Featured is a few hundred claims the
  // index already knows, so folding them in would pin them above what the viewer searched for.
  //
  // The allowlist is one of its inputs — the ids are empty while it resolves — so it belongs in the
  // settling state, or the empty message paints and is then replaced by the list.
  // The saved hydration counts, but only for All — it is the only source that merges those rows.
  //
  // Without it a warm catalog can settle first, and `keepSelectableTopics` reconciles against a menu
  // built while the saved rows still look topicless: it drops the viewer's topic selection, and the
  // rows it was about vanish. The other sources never see those rows, so waiting for them there
  // would hold Featured behind a lookup it does not use.
  // All merges four sets, and three of them carry their topics only through an entity lookup — so
  // the tab is settled when *every* one of those has answered, not just the tagged one.
  //
  // The saved, opponent and curated rows are all in this list, and `topicsByClaimId` is built from
  // their entities. Miss one and `keepSelectableTopics` reconciles against a menu those rows have
  // not contributed to yet, dropping the viewer's topic selection and the rows it was about. The
  // opponent's is the one that moves: a new response remints its id list, which empties `entities`
  // until the batch lands.
  //
  // Only for All, because only All merges them. Featured would otherwise wait on lookups it never
  // shows.
  // The three merged lists, each waited on from the top of its own chain rather than at its last
  // link. A hydration lookup is keyed on ids that come from the query above it, so while that query
  // is in flight the id list is empty, the lookup is disabled rather than loading, and it reports
  // `isLoading: false` — the same trap `opponentCountPending` documents below, reached from here.
  //
  // Left at the last link, All was "settled" in the window before the saved rows or the opponent's
  // positions had arrived: the topic reconciliation then ran against a menu those rows had not
  // contributed to yet, and dropped a selection they would have kept.
  //
  // `recommendedLoading` is the deliberate exception — the parent of the curated branch, and not
  // waited on. Recommended is a curator's page for this pairing, offered when it exists; blocking
  // the whole All list on a lookup that may find nothing is worse than the narrow reconciliation
  // window it would close, and there is a test holding All open while that lookup is slow.
  // The tag's own page, and the one geo-chat lookup that rides with it. No merge to wait on any
  // more: the Claims tab is the graph's list (GEO-2798), so what used to be three extra sources
  // waited on here now has nowhere to arrive from.
  const taggedClaimsSettling = taggedScopePending || taggedCatalogLoading || taggedClaimsQuery.isLoading;

  // Which space each claim's card is drawn for — the space a debate would be published into, and
  // the space its sides are read from.
  //
  // One row per claim, against the space `tagDisplaySpaceId` picks for it. Nothing is collapsed,
  // because nothing was ever duplicated: a claim arrives once carrying every space it is tagged in.
  const taggedRowsNow = React.useMemo(
    () =>
      taggedClaimsSettling
        ? []
        : taggedCatalog.flatMap(claim => {
            if (isClaimExcluded(claim.entity.id)) return [];
            const spaceId = tagDisplaySpaceId(
              claim,
              spaceIds,
              candidate => canPublishDebateIn(candidate) && isClaimSpaceAllowed(candidate, spaceAllowlist)
            );
            if (!spaceId) return [];
            const row = rowFromEntity(claim.entity, spaceId);
            // Both gates again, against the space the row actually carries: `rowFromEntity` takes
            // geo-chat's session row whole where it has one, and that row names its own space.
            if (!row || !canPublishDebateIn(row.claim.space_id)) return [];
            return isClaimSpaceAllowed(row.claim.space_id, spaceAllowlist) ? [row] : [];
          }),
    [canPublishDebateIn, isClaimExcluded, rowFromEntity, spaceAllowlist, spaceIds, taggedCatalog, taggedClaimsSettling]
  );

  // Keyed on the tag as well as the session.
  //
  // The hold exists so a refetch doesn't blank the list, and it can only do that honestly while the
  // list is *the same list*. Featured and All are two catalogs behind one variable, so without the
  // tag in the key, switching source shows the previous source's rows until the new tag lands — and
  // lands instantly once both are cached, which is why it looked like the first few clicks did
  // nothing at all. The filters join it for the same reason: a search is a different list.
  /**
   * What the tagged queries are keyed by, as one value — so the hold below, which exists to bridge
   * a refetch of *the same* list, lets go when the list changes. The debounced topics rather than
   * the live ones, because that is what the query uses; spaces are not debounced on the way in, so
   * those are live.
   *
   * The eligible set is in it too, and it is the one nobody picks: it goes out with the query, so a
   * membership landing or a space ceasing to be publishable makes this a different corpus.
   *
   * Not the "Hide my positions" exclusion, though it goes out with the query as well. Pressing the
   * switch changes which rows show rather than which list this is, so the rows on screen are held
   * while the other answer arrives instead of being dropped for a skeleton.
   */
  const taggedListKey = `${sessionId}:${claimsTagId}:${debouncedSearch}:${spaceIds.join(',')}:${debouncedTopicIds.join(',')}:${eligibleSpaceIds === null ? 'any' : eligibleSpaceIds.join(',')}`;

  const taggedClaimsListed = useLastSettled(taggedRowsNow, taggedClaimsSettling, taggedListKey);
  const taggedClaimsSplit = React.useMemo(
    () => splitByDebated(taggedClaimsListed, isPairDebated),
    [taggedClaimsListed, isPairDebated]
  );
  const taggedClaims = taggedClaimsSplit.fresh;

  /**
   * GEO-3489. Today's claims as rows, each under its section.
   *
   * Spaces in `orderAgendaSpaces`' order, each space's sections in its agenda's order, and inside a
   * section the claims nobody has debated since the listing first. Then "Earlier this week": older
   * listings nobody has debated since, newest listing first. A claim listed in more than one place
   * shows once, at the first.
   *
   * Built only once every input to that order has answered, then held for the session by
   * `useStableListOrder`, so a debate recorded elsewhere or a refetch never moves a card under the
   * reader. Without geo-chat's counts — a failed lookup, or a geo-chat that does not count yet —
   * every claim reads as undebated and the agenda's own order stands.
   */
  const todaysSettling =
    todaysAgendasQuery.isLoading ||
    // The debaters decide the space order, and they come with the session — which, like the counts,
    // waits for Privy to restore who the viewer is. Until then neither has an answer to give.
    !geoChatReady ||
    viewerIdentityUnresolved ||
    sessionQuery.isLoading ||
    (todaysClaimIds.length > 0 &&
      (todaysClaimsQuery.isLoading ||
        todaysDebateCounts.isLoading ||
        todaysMembership.isLoading ||
        todaysScopePending));
  const todaysNow = React.useMemo(() => {
    if (todaysSettling) return NO_TODAYS;
    const entitiesById = new Map(todaysAgendasQuery.claimEntities.map(entity => [normId(entity.id), entity]));
    const debatesOf = (claimId: string) => todaysCountsByClaim?.get(claimId);
    const listed = new Set<string>();
    const rowOf = (claimId: string, spaceId: string) => {
      if (listed.has(claimId) || isClaimExcluded(claimId)) return null;
      const entity = entitiesById.get(claimId);
      const row = entity ? rowFromEntity(entity, spaceId) : null;
      if (!row || !canPublishDebateIn(row.claim.space_id)) return null;
      listed.add(claimId);
      return row;
    };

    const sections: TodaysSection[] = [];
    const items: TodaysItem[] = [];
    const spaceOrder = orderAgendaSpaces(todaysAgendaSpaceIds, todaysMembership.debatersIn);
    for (const { section, claimIds } of todaysSectionsInOrder(todaysAgendas.spaces, spaceOrder, debatesOf)) {
      const rows = claimIds.flatMap(claimId => rowOf(claimId, section.spaceId) ?? []);
      if (rows.length === 0) continue;
      const key = todaysSectionKey(section.spaceId, section.id);
      sections.push({ key, name: section.name, defaultOpen: true, sectionId: section.id });
      items.push(
        ...rows.map(row => ({
          row,
          sectionKey: key,
          scope: todaysCardScope(
            section.agendaId,
            section.listedOn,
            debatesOf(normId(row.claim.claim_entity_id)),
            section.id
          ),
        }))
      );
    }
    const earlier = todaysAgendas.earlier.flatMap(listing => {
      if ((debatesOf(listing.claimId) ?? 0) > 0) return [];
      const row = rowOf(listing.claimId, listing.spaceId);
      return row
        ? [
            {
              row,
              sectionKey: EARLIER_THIS_WEEK_SECTION,
              scope: todaysCardScope(listing.agendaId, listing.listedOn, debatesOf(listing.claimId)),
            },
          ]
        : [];
    });
    if (earlier.length > 0) {
      sections.push({
        key: EARLIER_THIS_WEEK_SECTION,
        name: 'Earlier this week',
        defaultOpen: false,
        sectionId: EARLIER_THIS_WEEK_SECTION,
      });
      items.push(...earlier);
    }
    return { sections, items };
  }, [
    canPublishDebateIn,
    isClaimExcluded,
    rowFromEntity,
    todaysAgendas,
    todaysAgendasQuery.claimEntities,
    todaysCountsByClaim,
    todaysMembership.debatersIn,
    todaysSettling,
    todaysAgendaSpaceIds,
  ]);
  const todaysHeld = useLastSettled(todaysNow, todaysSettling, sessionId);
  const todaysSections = useStableListOrder(todaysHeld.sections, todaysSectionKeyOf, sessionId);
  const todaysItems = useStableListOrder(todaysHeld.items, todaysItemKeyOf, sessionId);
  const todaysSectionByRow = React.useMemo(
    () => new Map(todaysItems.map(item => [claimRowKey(item.row), item.sectionKey])),
    [todaysItems]
  );
  const todaysClaimsListed = React.useMemo(() => todaysItems.map(item => item.row), [todaysItems]);
  const todaysClaimsSplit = React.useMemo(
    () => splitByDebated(todaysClaimsListed, isPairDebated),
    [isPairDebated, todaysClaimsListed]
  );
  const todaysClaims = todaysClaimsSplit.fresh;
  /** Every row the tab lists, the pair's already-debated fold included. */
  const todaysListedCount = todaysClaimsListed.length;
  /**
   * The agendas failed before the tab had anything to show. The agendas are read once per visit,
   * but the claims behind the cards can still refetch, and one that fails later keeps the list it
   * already has, as the queries themselves do, rather than taking the tab out from under someone
   * reading it.
   */
  const todaysFailed = Boolean(todaysAgendasQuery.error) && todaysListedCount === 0;
  /** What the pair land on: claims they can still request, in the sections that start open. */
  const todaysLandingCount = React.useMemo(
    () => todaysClaims.filter(claim => todaysSectionByRow.get(claimRowKey(claim)) !== EARLIER_THIS_WEEK_SECTION).length,
    [todaysClaims, todaysSectionByRow]
  );
  /** In the strip while it is settling or once it has a row. */
  // Always there while the picker is agenda-only (GEO-3733): it is where the pair land when nothing
  // else has a claim, and where an agenda outage is drawn.
  const todaysOffered = AGENDA_ONLY_PICKER || (!todaysFailed && (todaysSettling || todaysListedCount > 0));

  /**
   * Both of you hold the same side: nothing to debate. What "Hide agreed" takes off their tab.
   *
   * Asked of both records of the viewer's side, and agreement only when neither says otherwise. The
   * graph's (`viewerPositionOf`) carries this page's own in-flight answers; geo-chat's is what the
   * card's Request debate is gated on. A side switched somewhere else reaches geo-chat while the
   * graph is still behind, and hiding on the graph alone hid a claim whose button would be live.
   * Where the two disagree the claim stays — showing a dead row for a moment is the cheaper mistake.
   */
  const isAgreed = React.useCallback(
    (claim: DebateRematchClaim) => {
      const theirs = opponentPositionOf(claim);
      if (theirs === null || viewerPositionOf(claim) !== theirs) return false;
      const chat = chatPositionFor(claim.claim.claim_entity_id, claim.claim.space_id);

      return chat === undefined || chat === theirs;
    },
    [chatPositionFor, opponentPositionOf, viewerPositionOf]
  );

  /**
   * GEO-3148. The Matches tab: the opponent's positions that you hold the other side of, not yet
   * debated between you. Every one shows Request debate, which is why the cards need no badge.
   *
   * Drawn from the opponent's list rather than fetched, because a match *is* one of their positions,
   * so it waits on, holds through and fails with exactly what that list does.
   */
  const matchClaims = React.useMemo(() => opponentClaims.filter(isRematchable), [isRematchable, opponentClaims]);
  /**
   * Related and "From this debate" can leave the strip; the rest are always there. A choice — or a
   * landing — on a tab that has gone falls back to their positions rather than leaving the viewer on
   * a tab with no button to get back to it.
   */
  const isTabOffered = (candidate: PickerTab) =>
    candidate === 'lobby'
      ? lobbyOffered
      : candidate === 'todays'
        ? todaysOffered
        : candidate === 'related'
          ? relatedOffered
          : candidate === 'debate'
            ? debateOffered
            : true;
  //
  // Read from state alone — the choice or the latched landing, never `landingNow` — so the tab drawn
  // is always the one the queries were enabled for: `browsing` is derived from the same state, and
  // a landing on Explore drawn a render before it was latched would flash Explore's empty list.
  const settledTab: PickerTab | null =
    chosenForSession !== null && isTabOffered(chosenForSession)
      ? chosenForSession
      : landedForSession === null
        ? null
        : isTabOffered(landedForSession)
          ? landedForSession
          : AGENDA_ONLY_PICKER
            ? 'todays'
            : 'opponent';
  /** Nothing chosen and the landing not latched yet: the list holds its skeleton and no tab is marked. */
  const landingPending = settledTab === null;
  // Matches stands in while the landing is pending. Nothing is drawn from it in that window — the
  // list is a skeleton — but every derivation below wants a tab.
  const tab: PickerTab = settledTab ?? 'matches';
  /** The tab the strip marks, which is none until there is one. */
  const activeTab = landingPending ? null : tab;

  // One-off decisions need a settled answer, including the mount refetch of cached positions.
  const opponentTabError = sessionQuery.error ?? positions.error ?? opponentEntitiesQuery.error ?? agendaFilterError;
  const opponentLandingPending =
    sessionQuery.isLoading || positions.isLoading || positions.isFetching || opponentClaimsSettling;

  // Hide the matches the viewer arrived with for this visit to Their positions. Keep the snapshot
  // through position changes, searches and filter changes so creating a match never takes its card
  // away. Leaving the tab (or changing session) clears it; the next visit uses the current matches.
  const viewingOpponent = activeTab === 'opponent';
  const [hiddenMatches, setHiddenMatches] = React.useState<{
    sessionId: string;
    keys: ReadonlySet<string>;
  } | null>(null);
  const currentMatchKeys = React.useMemo(() => new Set(matchClaims.map(claimRowKey)), [matchClaims]);
  const hiddenMatchKeys =
    viewingOpponent && hiddenMatches?.sessionId === sessionId ? hiddenMatches.keys : currentMatchKeys;
  if (hiddenMatches !== null && (!viewingOpponent || hiddenMatches.sessionId !== sessionId)) {
    setHiddenMatches(null);
  } else if (
    viewingOpponent &&
    hiddenMatches === null &&
    (opponentClaimsListed.length > 0 || (!opponentLandingPending && !opponentTabError))
  ) {
    // Wait for the initial list, but freeze immediately if a refetch is holding existing rows.
    setHiddenMatches({ sessionId, keys: hiddenMatchKeys });
  }
  const opponentClaimsUnmatched = React.useMemo(
    () => opponentClaims.filter(claim => !hiddenMatchKeys.has(claimRowKey(claim))),
    [hiddenMatchKeys, opponentClaims]
  );

  /**
   * Their positions as the tab's badge, the landing and the filter menus count them. Not what the
   * list draws, which holds a claim agreed with *on* the tab rather than dropping it under the press
   * — see `visibleClaims`.
   */
  const opponentClaimsShown = React.useMemo(
    () => (hideAgreed ? opponentClaimsUnmatched.filter(claim => !isAgreed(claim)) : opponentClaimsUnmatched),
    [hideAgreed, isAgreed, opponentClaimsUnmatched]
  );

  /**
   * Whether they have taken a side on anything at all — the debated ones included, which their tab
   * folds away rather than drops. What the Matches empty state says and offers turns on this, not on
   * `opponentClaims`, which is only the undebated half. The landing and the badge count that half on
   * purpose: they are about what is new.
   */
  const opponentHasPositions = opponentClaimsListed.length > 0;
  /** Matches already debated, which Matches leaves out and "Their positions" folds away. */
  const debatedMatchCount = React.useMemo(
    () => opponentClaimsSplit.debated.filter(isRematchable).length,
    [isRematchable, opponentClaimsSplit.debated]
  );

  const returnFromSession = React.useCallback(
    (endedSession: DebateRematchSession) => {
      if (exitStartedRef.current) return;
      exitStartedRef.current = true;

      const returnDestination = consumeDebateReturnDestination();
      if (returnDestination) {
        router.replace(returnDestination);
        return;
      }

      if (endedSession.source_debate_id === null) {
        if (window.history.length > 1) {
          router.back();
          return;
        }

        const opponentProfileSpaceId = endedSession.participants.find(
          participant => participant.user_id !== currentUserId
        )?.profile_space_id;
        router.replace(`/space/${opponentProfileSpaceId ?? endedSession.source_space_id}`);
        return;
      }

      router.replace(`/space/${endedSession.source_space_id}/debates`);
    },
    [consumeDebateReturnDestination, currentUserId, router]
  );

  // "Debate now" = claims the opponent has responded to; the tab badge counts them.
  const opponentPositionCount = React.useMemo(
    () => opponentClaimsShown.filter(claim => opponentPositionOf(claim) !== null).length,
    [opponentClaimsShown, opponentPositionOf]
  );

  /** The viewer's own, counted off the same list the tab draws — see `opponentPositionCount`. */
  const viewerPositionCount = React.useMemo(
    () => viewerClaims.filter(claim => viewerPositionOf(claim) !== null).length,
    [viewerClaims, viewerPositionOf]
  );

  /**
   * GEO-2656. The badge drew `0` from the very first paint, because the count is derived from a
   * list that is empty until the lookups behind it land.
   *
   * It is not a separate, faster count, and cannot be one: the tab leaves out claims the session
   * excludes, claims in spaces that cannot publish, and positions taken in a space other than the
   * claim's own, and no server-side count can say any of that. A one-hop count differed from the
   * list by up to 3 on testnet's busiest voters, which would show one number and then correct it.
   * So the number is still the list's length, and what got faster is the list: the claim entities
   * are asked for by person, alongside positions, rather than by the ids positions returns
   * (`useAnsweredClaimEntities`). What is left is positions and then the session's rematch rows.
   *
   * Zero is not a neutral placeholder here. It is a specific, confident claim — "this person holds
   * no positions" — and it is usually wrong, on the one tab whose whole purpose is their
   * positions. A viewer who reads it and switches away has been told something false.
   *
   * `positions.isLoading` has to be part of this. The rematch rows are keyed on ids that come
   * *from* positions, so while positions is still in flight the id list is empty, that query is
   * disabled rather than loading, and nothing downstream reports as pending.
   *
   * `sessionQuery.isLoading` for the same reason, one step further up. Participants come from the
   * session, positions are keyed on participants, and the claim lookups are keyed on positions — so
   * while the session is in flight the whole chain below it is disabled rather than loading and
   * reports nothing. That window is reachable: the route keeps this component when it moves between
   * rematches, and the held list is dropped on the way (see `useLastSettled`), so without this the
   * badge answers `0` for a session it has not read yet.
   *
   * Once a settled list exists the number is shown even while a refetch is in flight: a new
   * response from the opponent restarts the lookups, and `useLastSettled` is still holding a list
   * that is correct for every claim already on it. Going back to a skeleton there would flicker
   * the badge on exactly the event that ought to be invisible.
   */
  // A failed lookup empties Matches and Their positions, and a `0` would call the outage "none".
  const opponentCountPending =
    opponentClaims.length === 0 &&
    (sessionQuery.isLoading || positions.isLoading || opponentClaimsSettling || Boolean(opponentTabError));

  /**
   * The same rule for the same reason: `0` is a claim about the viewer's own backlog, and it is
   * wrong for as long as the chain behind it is still running.
   *
   * Not `publishabilityPending`, though it is tempting here — a debater's own responses often live
   * in their personal space, `canPublishDebateIn` fails open until the space types land, and the
   * number can therefore settle high and narrow as they resolve. It narrows because *the list
   * narrows*: fail-open is what keeps a slow lookup from emptying the tab, and this number is of
   * the rows the tab draws. Holding it back through that window would put a skeleton on the tab
   * over a list already showing rows, which is a worse thing to be told than a count that follows
   * what is under it. (Behind the `length === 0` guard the term did nothing either way: fail-open
   * means the provisional rows are already there, so the guard is false wherever it would matter.)
   */
  /**
   * The viewer's own two sources, as `opponentTabError` is the opponent's — and the same pair the
   * tab below draws its error state from, so the number and the list are answering one question.
   * Named up here because the badge is decided long before `tabError`, which is the composite.
   */
  const viewerTabError = sessionQuery.error ?? positions.error ?? viewerEntitiesQuery.error ?? agendaFilterError;
  const viewerCountPending =
    viewerClaims.length === 0 &&
    // The failure belongs with the loading flags rather than beside them: react-query drops
    // `isLoading` on failure, so an outage leaves every flag false over an empty list and reads
    // from here exactly like somebody who has answered nothing. Inside the `length === 0` guard,
    // so a held list keeps its number through a refetch that failed — those rows are still right.
    (sessionQuery.isLoading || positions.isLoading || viewerClaimsSettling || Boolean(viewerTabError));

  /**
   * "From this debate" counts what it lists: published claims, and not already-debated ones, since
   * the tab folds those away. Unpublished claims join the count as they join the list (GEO-3312).
   *
   * Held as a skeleton rather than a `0` while extraction is still running or claims are still
   * publishing and nothing has arrived: "none yet" is the true answer, and `0` reads as "none".
   */
  const debateClaimCount = React.useMemo(
    () => debateItems.filter(item => !isPairDebated(item.row)).length,
    [debateItems, isPairDebated]
  );
  // Against what the count shows, not what is listed: rows the pair already debated are folded away
  // and not counted, so with only those in hand the badge would otherwise read `0` while more come.
  const debateCountPending =
    debateClaimCount === 0 && (debateItemsSettling || debateExtractionRunning || debatePublishingCount > 0);

  /* -----------------------------------------------------------------------------------------------
   * GEO-3148. Where the pair land.
   *
   * Each tab says whether it has something, or that it does not know yet; `resolveLandingTab` takes
   * the first with something. Settled the way a one-off decision needs: `isFetching` as well as
   * `isLoading` on positions, because a cached answer reads as settled while the mount refetch is
   * still out, and yesterday's empty answer would land the pair somewhere for good.
   * ---------------------------------------------------------------------------------------------*/
  const landingStates: [PickerTab, LandingState][] = [
    // GEO-3995. First whenever the lobby the pair came from has a highlight they can debate. With no
    // lobby it is empty as soon as the session says so, and nothing after it waits.
    ['lobby', listLandingState(lobbyClaimsSettling, lobbyClaims.length)],
    // First whenever an agenda lists a claim this pair can debate in a section that starts open
    // (GEO-3489): landing on one closed "Earlier this week" heading is landing on nothing to see.
    // Every input is the session's or the graph's, so both of the pair land on the same tab.
    // Agenda-only, a failure lands here (GEO-3733): it is the tab that draws it, and the positions
    // tabs would only draw the same outage.
    [
      'todays',
      todaysFailed ? (AGENDA_ONLY_PICKER ? 'filled' : 'empty') : listLandingState(todaysSettling, todaysLandingCount),
    ],
    // A lookup that failed cannot say whether there are matches. It is not a reason to wait either.
    ['matches', opponentTabError ? 'empty' : listLandingState(opponentLandingPending, matchClaims.length)],
    // Empty while extraction is still running counts as empty: landing on "pulling the claims out"
    // is a weaker first screen than the next tab with something on it.
    [
      'debate',
      // A stored opt-in is unknown before hydration. Wait here rather than landing and reporting
      // a later tab too early; Today's claims and Matches can still win without waiting.
      AGENDA_ONLY_PICKER
        ? 'empty'
        : !featureFlagsHydrated && sourceDebateId !== null
          ? 'pending'
          : debateOffered
            ? listLandingState(debateItemsSettling, debateClaimCount)
            : 'empty',
    ],
    // Hidden while agenda-only, and not waited on: its discovery waits on the source debate.
    ['related', AGENDA_ONLY_PICKER ? 'empty' : listLandingState(relatedClaimsSettling, relatedClaims.length)],
    // Here a failure *is* something to land on: the tab draws it with a retry, where landing on
    // Explore would hide it.
    // Counted with "Hide agreed" applied, so a pair who agree on everything of theirs are not landed
    // on a tab that opens empty.
    ['opponent', opponentTabError ? 'filled' : listLandingState(opponentLandingPending, opponentClaimsShown.length)],
  ];
  const landingNow = landedForSession ?? resolveLandingTab(landingStates);

  React.useEffect(() => {
    if (landedForSession !== null || landingNow === null) return;
    setLanding({ sessionId, tab: landingNow });
  }, [landedForSession, landingNow, sessionId]);

  // Reported apart from the latch, and through the ref-guarded hook: Strict Mode runs a mount's
  // effects twice, both before the latch commits, and a report inside the latch's effect went out
  // twice. Keyed on the session, because the route reuses this page between rematches.
  useEffectOnceWhen(
    landingNow !== null,
    () =>
      captureLandingTab({
        rematchSessionId: sessionId,
        tab: landingNow!,
        choseFirst: chosenForSession !== null,
        fromTheLobby: lobbyId === null ? null : lobbyClaims.length,
        todaysClaims: todaysClaims.length,
        matches: matchClaims.length,
        debateClaims: debateClaimCount,
        related: relatedClaims.length,
        theirPositions: opponentClaimsShown.length,
      }),
    sessionId
  );

  // GEO-3505: a match made after the picker loaded goes to the top of Matches, tagged New, but
  // waits while the viewer is working the list or scrolled down, so nothing moves under them.
  const arrivalHold = useArrivalHold(activeTab === 'matches');
  const matchArrivals = useNewArrivalsFirst(matchClaims, claimRowKey, {
    resetKey: sessionId,
    settled: !opponentLandingPending,
    hold: arrivalHold.hold,
  });

  // Recommended is offered only when a curator has a page for this pairing; the order is fixed, so
  // a source that appears doesn't reshuffle the ones already in the menu. The rest are in the hub's
  // order — All claims, Featured, My positions — so the same menu means the same thing on both
  // surfaces.
  /**
   * `hasRecommended` alone would drop the option — and with it the whole menu — for as long as the
   * next pairing's lookup is out, then put it back. Holding it while it is the source on screen is
   * the same rule `chosenRecommendedIsGone` applies to the selection: let go once the answer is in,
   * not while it is in flight.
   */
  const offersRecommended = hasRecommended || source === 'recommended';
  const sourceOptions = React.useMemo<HubFilterOption<ExploreSource>[]>(
    () =>
      (offersRecommended ? (['recommended', 'all'] as const) : (['all'] as const)).map(value => ({
        value,
        label: CLAIMS_SOURCE_LABELS[value],
      })),
    [offersRecommended]
  );

  /**
   * A menu of one is not a choice.
   *
   * Without a curated page for this pairing there is nothing to pick between, and Explore reads as
   * the hub's does: a search box and the two facet menus over one list.
   */
  const offersSourceMenu = sourceOptions.length > 1;

  const claims =
    tab === 'lobby'
      ? lobbyClaims
      : tab === 'todays'
        ? todaysClaims
        : tab === 'matches'
          ? matchArrivals.items
          : tab === 'opponent'
            ? opponentClaimsUnmatched
            : tab === 'related'
              ? relatedClaims
              : tab === 'debate'
                ? debateClaims
                : source === 'recommended'
                  ? curatedClaims
                  : source === 'mine'
                    ? viewerClaims
                    : // Featured and All are the same list asked of two tags. Nothing is merged into either
                      // any more (GEO-2798): the Claims tab is the graph's answer, and the session's own rows
                      // live on the opponent's tab and under Recommended, where they always also were.
                      taggedClaims;

  // The same tab's rows that the pair have already debated, drawn apart below the new ones. Not on
  // Matches, which is the undebated ones by definition: those live under "Their positions".
  const debatedClaims =
    tab === 'lobby'
      ? lobbyClaimsSplit.debated
      : tab === 'todays'
        ? todaysClaimsSplit.debated
        : tab === 'matches'
          ? NO_CLAIMS
          : tab === 'opponent'
            ? opponentClaimsSplit.debated
            : tab === 'related'
              ? relatedClaimsSplit.debated
              : tab === 'debate'
                ? debateClaimsSplit.debated
                : source === 'recommended'
                  ? curatedClaimsSplit.debated
                  : source === 'mine'
                    ? viewerClaimsSplit.debated
                    : taggedClaimsSplit.debated;

  // Whether the list on screen was narrowed by its own query. Only the tagged sources are.
  const graphFiltered = tab === 'explore' && source === 'all';

  // Only the tagged sources are narrowed by their query. Matches, the two position tabs, Related and
  // Recommended are lists fetched by id, so nothing narrowed them on the way in and the filters below
  // run here.
  /**
   * The three dimensions the client-side lists narrow by, each testable on its own.
   *
   * One predicate each because they are read three times — the list, and a menu per dimension — and
   * a menu counted over anything other than the rows its *siblings* allow stops describing the list
   * under it. Both of these menus did that: neither knew about the search box (nor, while it lasted,
   * about the "Matches only" switch), so a menu could offer an option with a count beside it that
   * produced nothing when picked.
   *
   * Both dimensions are AND, and both menus are co-occurrence over the rows that already carry the
   * selection. Topics have been since GEO-2696 — {@link carriesEveryTopic} asks for every picked one,
   * or a menu would offer a topic with no claim in common with what is picked and empty the list.
   * Spaces joined them with GEO-3223, when the two became one row of pills: they used to be OR, with
   * a menu that left its own selection out. Each count answers "what would picking this leave".
   */
  const passesSpace = React.useCallback(
    // Canonically, as everything that joins a row's space to another source's now is. A row carries
    // whichever spelling its source used — a Related row built from the graph carries bare hex where
    // the selection made on the opponent's tab carries geo-chat's — so a raw `includes` hid a row
    // under a filter naming that very space.
    //
    // AND since GEO-3223, as topics are: spaces and topics are one row of pills that narrow together.
    // A row is drawn under one space, so two picked spaces leave nothing — which the menu never
    // offers, because counted as co-occurrence it drops every space but the picked one.
    (claim: DebateRematchClaim) => spaceIds.every(spaceId => idEquals(spaceId, claim.claim.space_id)),
    [spaceIds]
  );
  const passesTopics = React.useCallback(
    (claim: DebateRematchClaim) => carriesPickedTopics(claim.claim.claim_entity_id, claim.claim.space_id),
    [carriesPickedTopics]
  );
  // The claim's text, or the name of a topic it carries here (GEO-3223) — the same two ways
  // Explore's query answers a search.
  const passesSearch = React.useCallback(
    (claim: DebateRematchClaim) =>
      !debouncedSearch || claimTextMatches(claim, debouncedSearch) || searchTopicsOn(claim).length > 0,
    [debouncedSearch, searchTopicsOn]
  );

  // Both menus come from the server's own count over the tag (GEO-2796), each counted as
  // co-occurrence over every dimension, its own included — spaces as well as topics since GEO-3223.
  // Counting from the rows could only ever describe the page in hand, which is the thing paging makes
  // wrong.
  //
  // Filtered by publishability on the way out: the server was sent the viewer's allowlist, but not
  // which spaces can carry a published debate — that is derived from the claims themselves.
  //
  // Only for the tagged sources. The opponent's tab and Recommended are lists fetched by id, and
  // they are deliberately *not* narrowed by the viewer's allowlist — a debater's own claims live in
  // their personal space, which nobody else has joined. Their spaces have to be in the menu with
  // them or the rows are visible and unfilterable, so those two count from the rows on screen.
  //
  // This is what the menu offers before the viewer's own selection is folded back in: the spaces that
  // actually *have* claims under the filters, rather than every space the viewer may see.
  // On their tab, without the claims "Hide agreed" takes out: a menu counting them offered a space or
  // topic whose only claims are hidden, and picking it emptied the list. The list itself still reads
  // `claims`, so a claim agreed with on screen is held rather than dropped — see `visibleClaims`.
  const facetClaims = tab === 'opponent' ? opponentClaimsShown : claims;
  /**
   * The client-side lists' rows under every filter: what both of their menus count, and how many
   * claims they list. `null` on the tagged source, whose query does all of that on the server.
   */
  const narrowedFacetClaims = React.useMemo(
    () =>
      graphFiltered
        ? null
        : facetClaims.filter(claim => passesSpace(claim) && passesTopics(claim) && passesSearch(claim)),
    [facetClaims, graphFiltered, passesSearch, passesSpace, passesTopics]
  );
  const offeredSpaces = React.useMemo(
    () =>
      narrowedFacetClaims === null
        ? taggedSpaceFacet.spaces
            .filter(space => canPublishDebateIn(space.id) && isClaimSpaceAllowed(space.id, spaceAllowlist))
            .map(space => ({ id: space.id, name: null, count: space.count }))
        : // Co-occurrence over the narrowed rows, the space selection included: spaces are AND
          // (GEO-3223), so a space's count is what picking it would leave.
          countBy(narrowedFacetClaims.map(claim => ({ id: claim.claim.space_id, name: null }))),
    [canPublishDebateIn, narrowedFacetClaims, spaceAllowlist, taggedSpaceFacet.spaces]
  );

  // A space picked while the gates were still passing everything has to be let go once they reject
  // it, or it keeps narrowing every request while every row it returns is dropped.
  //
  // Let go on the *gates*, not on the menu. `keepSelectedVisible` puts a picked space back on the
  // menu at zero — deliberately, so it can be un-picked rather than vanishing under the cursor —
  // so a rule that pruned to what the menu offers could never drop the one thing it is for. Held
  // while the gates are still resolving: until they land they pass everything, so a space cleared
  // against them would be cleared on nothing.
  React.useEffect(() => {
    if (allowlistPending) return;
    setSpaceIds(current => {
      const kept = current.filter(id => canPublishDebateIn(id) && isClaimSpaceAllowed(id, spaceAllowlist));
      return kept.length === current.length ? current : kept;
    });
  }, [allowlistPending, canPublishDebateIn, spaceAllowlist]);

  // Same split: the tag's menu is the server's count, and the other two are counted from their own
  // rows — co-occurrence over the claims that already carry every picked topic, so the menu offers
  // what appears alongside the selection and nothing on it can lead to an empty list.
  const facetTopics = React.useMemo(() => {
    if (narrowedFacetClaims === null) return orderFacetOptions(taggedTopicFacet.topics, topicIds);
    return orderFacetOptions(countRowTopics(narrowedFacetClaims), topicIds);
  }, [countRowTopics, narrowedFacetClaims, taggedTopicFacet.topics, topicIds]);

  /**
   * "From this debate" is one debate's claims in one space, so the space and topic menus are not
   * drawn on it — and a selection carried over from Explore must not narrow a list whose filter bar
   * is not there to clear it. Search still applies.
   */
  // "From the lobby" too (GEO-3995): the hosts' short list, searched but not faceted.
  const searchOnly = tab === 'debate' || tab === 'lobby';
  const narrowedClaims = React.useMemo(
    () =>
      graphFiltered
        ? claims
        : searchOnly
          ? claims.filter(passesSearch)
          : claims.filter(claim => passesSpace(claim) && passesTopics(claim) && passesSearch(claim)),
    [claims, graphFiltered, passesSearch, passesSpace, passesTopics, searchOnly]
  );

  /**
   * The already-debated rows under the same filters the viewer has set.
   */
  const narrowedDebatedClaims = React.useMemo(
    () =>
      graphFiltered
        ? debatedClaims
        : searchOnly
          ? debatedClaims.filter(passesSearch)
          : debatedClaims.filter(claim => passesSpace(claim) && passesTopics(claim) && passesSearch(claim)),
    [debatedClaims, graphFiltered, passesSearch, passesSpace, passesTopics, searchOnly]
  );

  /**
   * "Hide my positions" (GEO-2863): the viewer's answered backlog, out of the way.
   *
   * A toggle here where the hub collapses outright, because the same fact means opposite things on
   * the two surfaces. The hub hides an answered claim because browsing is about finding something
   * new and a claim you have taken a side on is one you are done with. Here `debateRequestGate`
   * refuses a request from someone holding no position — "with no position at all there is nothing
   * to agree about" — so an answered claim is one you can act on rather than one you are finished
   * with, and it cannot simply be collapsed the way the hub's is.
   *
   * It is on by default all the same, because the tabs then do one job each: what the pair can go
   * again on right now is Matches (GEO-3148), and this is the
   * other half of the flow — finding a claim to take a side on. Nothing becomes unreachable, since
   * a claim only the viewer has answered cannot be requested from either tab; the gate needs both
   * sides. And the claim answered *here*, which is the one a press away from a request, is kept by
   * the indefinite hold below rather than folded away under the viewer.
   *
   * What it hides is the backlog they arrived with — a reader with a long history of positions
   * scrolling past all of them to reach a claim they have not seen, which is what was reported.
   *
   * Never on "My positions", which is that backlog by definition and would be left permanently
   * empty — a broken tab rather than a filter. The switch is not drawn there either, so the state
   * cannot be set from a tab where it does nothing.
   */
  const hidesAnswered = tab === 'explore' && source !== 'mine' && hideMyPositions;

  /**
   * Whether the lookup carrying this viewer's side has answered for the list on screen.
   *
   * Needed because "geo-chat has no row for this claim" and "geo-chat has not been asked yet" both
   * arrive as a missing row, and over a tag catalogue the first is the *ordinary* case — most
   * claims have no row until somebody answers them. Reading them both as unknown meant a claim the
   * viewer answered right here went straight from unknown to answered, was never once recorded as
   * on-screen-unanswered, and so was dropped on the spot — with the indefinite hold that exists to
   * keep it doing nothing at all, on the exact path this page is for.
   *
   * Per source, because a different query answers for each: the tag's rows for Explore's two
   * catalogues, the curated lookup for Recommended.
   *
   * Two signals rather than one, and the difference is the error term — the same split the hub
   * keeps between `taggedAnswersReady` and `answersInFlight`.
   *
   * `rowsSettled` asks whether the answer can be *trusted*, which is what deciding a missing row
   * needs: a lookup that failed knows nothing, so its rows stay unknown and are never hidden.
   *
   * `rowsInFlight` asks only whether it is still running, which is what every gate about *waiting*
   * needs. Driving those off the error term too meant a failed metadata lookup — one `tabError`
   * deliberately treats as survivable — left the tab hiding every unclassified claim behind an
   * endless "Looking for claims…", with no way out but a reload.
   */
  const rowsSettled =
    source === 'recommended'
      ? !curatedClaimsQuery.isLoading && !curatedClaimsQuery.error
      : !taggedClaimsSettling && !taggedClaimsQuery.error;
  const rowsInFlight = source === 'recommended' ? curatedClaimsQuery.isLoading : taggedClaimsSettling;

  const answeredStateOf = React.useCallback(
    (claim: DebateRematchClaim): AnsweredState => {
      const position = chatPositionFor(claim.claim.claim_entity_id, claim.claim.space_id);
      if (position !== undefined) return position === null ? 'unanswered' : 'answered';
      // No row, and the lookup has answered: geo-chat holds no position for this viewer here, which
      // is a real answer. Still out, and it is not one — hiding on a lookup that has not run takes
      // a row away from under someone before anyone knew whether they had answered it.
      return rowsSettled ? 'unanswered' : 'unknown';
    },
    [chatPositionFor, rowsSettled]
  );

  // Kept for good rather than folded after a moment — see `holdMs`. A claim answered here is one
  // the viewer is a press away from requesting a debate on, so the switch hides the backlog they
  // arrived with and never the position they just took.
  const browseVisibleClaims = useCollapseAnswered(narrowedClaims, {
    keyOf: claimRowKey,
    answeredStateOf,
    enabled: hidesAnswered,
    holdMs: null,
    // Same reuse, same reason. A claim seen unanswered opposite one opponent is not seen for the
    // next, and with `holdMs: null` an inherited record keeps it on screen for good — exactly the
    // backlog this hides.
    resetKey: sessionId,
    // Same rule as the hub's: a row nobody has classified yet is not ready to be drawn while the
    // lookup that would classify it is still out.
    classifying: rowsInFlight,
  });

  /**
   * "Hide agreed" on their tab, through the same hook so it keeps the same promise: the agreed
   * claims the viewer arrived with are hidden, and one they agree with *here* stays. Taking a side
   * under the cursor and having the card vanish reads as the press missing, and the side they took
   * may be one they are about to flip.
   *
   * Its own instance rather than a second state on the one above, so a claim seen on Explore is not
   * remembered as seen here. Both sides are on the session's rows, which have settled by the time
   * the tab lists anything, so no row is ever unknown.
   */
  const hidesAgreed = tab === 'opponent' && hideAgreed;
  const agreedStateOf = React.useCallback(
    (claim: DebateRematchClaim): AnsweredState => (isAgreed(claim) ? 'answered' : 'unanswered'),
    [isAgreed]
  );
  const visibleClaims = useCollapseAnswered(browseVisibleClaims, {
    keyOf: claimRowKey,
    answeredStateOf: agreedStateOf,
    enabled: hidesAgreed,
    holdMs: null,
    resetKey: sessionId,
  });
  // The folded already-debated rows too, and through the hold for the same reason: their cards carry
  // the same position control, and the last one leaving takes the whole section with it.
  const visibleDebatedClaims = useCollapseAnswered(narrowedDebatedClaims, {
    keyOf: claimRowKey,
    answeredStateOf: agreedStateOf,
    enabled: hidesAgreed,
    holdMs: null,
    resetKey: sessionId,
  });
  /**
   * The switch is what left the new claims empty: it hid every one, or it hid every debated one and
   * there were no new ones. Either way the way out is the switch, not the filters or another tab.
   */
  const agreedEverything =
    hidesAgreed &&
    visibleClaims.length === 0 &&
    (narrowedClaims.length > 0 || (visibleDebatedClaims.length === 0 && narrowedDebatedClaims.length > 0));

  const hasFilters = Boolean(debouncedSearch || (!searchOnly && (spaceIds.length || topicIds.length)));

  // Only the tagged sources page; the rest arrive whole.
  //
  // "Hide my positions" used to empty each page as it landed, so the sentinel never left the
  // viewport and the list fetched the whole tag on the viewer's behalf. The server leaves those
  // claims out now (`excludeAnsweredBy`), so a page arrives with rows to show and there is nothing
  // to bound.
  const stillPaging = graphFiltered && visibleClaims.length === 0 && (taggedHasNextPage || rowsInFlight);

  /**
   * The list has rows and the switch is hiding all of them.
   *
   * The only empty state here that is true of a list *with rows in it*, which is why it has to come
   * before the ones about filters and about the corpus. Without it, `recommended` told a viewer
   * nothing was recommended for this pair when their recommendations were claims they had simply
   * already answered — and under a filter it was worse than wrong, offering "Clear filters" for
   * rows no filter was hiding.
   *
   * On the tagged source the backlog is left out by the server rather than collapsed, so "every
   * claim here is answered" arrives as an empty catalogue instead — the same shape as a catalogue
   * the filters leave nothing in. The two want different ways out, so an empty excluded catalogue
   * asks once how many it left out.
   */
  const excludedEmpty =
    graphFiltered &&
    Boolean(excludeAnsweredBy) &&
    !taggedCatalogLoading &&
    !taggedCatalogError &&
    taggedCatalog.length === 0 &&
    !taggedHasNextPage;
  const answeredHere = useTaggedAnsweredCount(claimsTagId, taggedFilters, excludedEmpty);
  const excludedEverything = excludedEmpty && (answeredHere.answeredCount ?? 0) > 0;
  const collapsedEverything =
    hidesAnswered && visibleClaims.length === 0 && (narrowedClaims.length > 0 || excludedEverything);
  const searchingMessage = hidesAnswered ? 'Looking for claims you haven’t answered yet…' : 'Looking for more claims…';

  // Not while the rows for what is already here are still coming. The two pull against each other
  // otherwise — see the hub, where fetching a page ahead of an empty list meant the catalog and the
  // row lookups ran back to back and the loading state never lifted.
  const mayFetchAhead = taggedHasNextPage && !rowsInFlight;

  // The same marker the hub draws, for the same gap: the moment after the viewer reaches the bottom,
  // where an unmarked pause reads as a list that has ended. Only with rows already showing — the
  // tab draws its own loading state before that.
  const loadingMore =
    graphFiltered && visibleClaims.length > 0 && taggedHasNextPage && (taggedFetchingNextPage || rowsInFlight);

  const sentinelRef = useInfiniteScrollSentinel({
    hasNextPage: mayFetchAhead,
    isFetchingNextPage: taggedFetchingNextPage,
    fetchNextPage: fetchNextTaggedPage,
    // Same reason as the hub's: a page of fifty can add three rows once the filter has run, so the
    // next one has to start well before the viewer reaches the bottom of what is showing.
    rootMargin: '1200px',
    // And measured against the layer this page scrolls in, not the viewport. `rootMargin` expands
    // the root, and the `fixed inset-0` wrapper below clips the sentinel before viewport
    // intersection is computed — so against the viewport the lead above buys nothing at all, which
    // is the same trap the hub had until it named its panel.
    rootSelector: '[data-rematch-scroll]',
  });

  // Each tab draws from a different set of queries, so each waits on its own. The allowlist narrows
  // the All tab alone now, so only that one waits for it.
  const tabIsLoading =
    sessionQuery.isLoading ||
    (tab === 'lobby'
      ? // Only on the first load: a host's new highlight re-keys the rows while the list holds, and
        // counting that as loading would unmount "Already debated" and fold it back up.
        lobbyTabPending
      : tab === 'todays'
        ? todaysSettling
        : tab === 'opponent' || tab === 'matches'
          ? // Through `opponentClaimsSettling` rather than listing its queries again, so the tab and the
            // badge above cannot come to different answers about the same list.
            positions.isLoading || opponentClaimsSettling
          : tab === 'related'
            ? relatedClaimsSettling
            : tab === 'debate'
              ? debateItemsSettling
              : tab === 'positions'
                ? viewerClaimsSettling
                : source === 'recommended'
                  ? recommendedLoading || curatedClaimsQuery.isLoading
                  : source === 'mine'
                    ? viewerClaimsSettling
                    : taggedClaimsSettling);

  // The menu, and the handlers that drive it. No default selection (GEO-3223): GEO-2789 ticked
  // every space the viewer belongs to, which read as "any of these" while spaces were OR. With spaces
  // AND, as one row with the topics, it would ask for claims tagged in all of them at once and empty
  // the list. Explore opens unfiltered, already scoped to the spaces the viewer may see.
  const { facetSpaces, onSpaceToggle, onSpacesClear } = useSpaceFilterMenu({
    offeredSpaces,
    spaceIds,
    setSpaceIds,
    memberSpaceIds: null,
    pending: false,
    seedSpent: true,
  });

  const tabError =
    sessionQuery.error ??
    (tab === 'lobby'
      ? // As on Related: the guest view's own failure takes the tab away; this is the rows failing.
        // Only on the first load: a host's new highlight re-keys the reads, and one failed read for
        // it must not swap a list already drawn for an error.
        lobbyTabError
      : tab === 'todays'
        ? // The agendas are the list. geo-chat's rows and counts beside them only refine it.
          todaysFailed
          ? todaysAgendasQuery.error
          : null
        : tab === 'opponent' || tab === 'matches'
          ? (positions.error ?? opponentEntitiesQuery.error ?? agendaFilterError)
          : tab === 'related'
            ? // Discovery's failure is deliberately *not* here: it takes the tab out of the strip rather
              // than showing an error, so a viewer on Related is on it because rows were found. What can
              // still fail is turning those ids into rows.
              relatedRowsError
            : tab === 'debate'
              ? // The payload and the graph lookup that splits it are the list; geo-chat's rows beside them
                // are metadata, as on All claims.
                (extractedClaimsQuery.error ?? debateEntitiesQuery.error ?? null)
              : source === 'mine'
                ? // The same two lookups the opponent's tab is built from, asked about the viewer. Shared
                  // with the Positions badge, which has to call an outage an outage rather than a zero.
                  viewerTabError
                : source === 'all'
                  ? // The page is the list, and it carries everything a row is built from — so its failure
                    // is the only one that leaves nothing to show. geo-chat's row lookup is metadata beside
                    // it: losing it costs the faces and the readiness, not the claims, and blanking the tab
                    // for that trades a short list for no list.
                    // Agenda-only, the agendas are part of the list: failed with none in hand, there is
                    // no list to ask for, and an empty one would read as "nothing eligible".
                    (taggedCatalogError ?? agendaFilterError)
                  : curatedClaimsQuery.error);

  // A topic the menu no longer offers is unpickable as well as empty — the chip filtering the
  // list would not be in the menu to clear. Unlike the Claims tab, the topics here arrive with
  // the claim rows rather than in a lookup behind them, so once the tab has settled an empty
  // menu is a real answer.
  React.useEffect(() => {
    // No source has a facet behind it any more, so every tab's own loading state is the whole
    // answer — the All tab used to wait on the index's facets as well.
    // `topicsSettling` for the same reason as on the hub: `facetTopics` is rebuilt from
    // `topicIds`, so reconciling while the selection is still debounced would re-run the effect on
    // its own output against one unchanged answer, and take the whole selection instead of the
    // single pick that didn't fit.
    // Not while the tab is in error either. react-query drops `isLoading` on failure, so an outage
    // looks exactly like a settled answer from here — and the answer it settles on is an empty
    // menu, because the entities the topics come from never arrived. Reconciling against that
    // reads "these topics no longer exist" and takes the viewer's selection with it, permanently:
    // the error clears, the rows come back, and the chips do not.
    //
    // Not covered by a test, deliberately rather than by omission. Five attempts at one here all
    // passed with this guard removed — the picker's four topic sources make "the menu is empty
    // *and* the tab is in error" hard to reach through the mocks. The hub's equivalent
    // (`facetsSettled` in claims-tab) is the same rule against one source, and it is pinned; this
    // is that rule, and it can only ever delay a prune, never cause a wrong one.
    //
    // And on a graph-filtered source, not before the *facet* has answered either. `tabIsLoading`
    // watches the catalog, which is a different query: switching back to a source whose page is
    // already cached settles it instantly while the facet is still out, and the menu it hands over
    // in that gap is empty for the same reason an outage's is. Same rule as the two above, applied
    // to the one source whose menu does not come from its own rows.
    //
    // `complete` rather than `settled`: with a search running, the counts are over the ids fetched
    // so far, and a topic whose claims are on a later page is missing from a menu that is otherwise
    // perfectly good to look at. Reconciling against that drops a selection that was never invalid.
    const resolved = !topicsSettling && !tabIsLoading && !tabError && (!graphFiltered || taggedTopicFacet.complete);
    setTopicIds(current => keepSelectableTopics(current, facetTopics, resolved));
  }, [facetTopics, graphFiltered, tabError, tabIsLoading, taggedTopicFacet.complete, topicsSettling]);

  // The curated tab groups by block rather than listing flat, but narrows on the same filters.
  const showsSections = tab === 'explore' && source === 'recommended';
  /** GEO-3489. Today's claims under their headings: what the filters leave, a heading with none hidden. */
  const showsTodaysSections = tab === 'todays';
  const todaysSectionsOpen = useTodaysSectionsOpen(todaysAgendas.newestDay);
  const visibleTodaysSections = React.useMemo(() => {
    if (!showsTodaysSections) return [];
    return todaysSections
      .map(section => ({
        ...section,
        claims: visibleClaims.filter(claim => todaysSectionByRow.get(claimRowKey(claim)) === section.key),
      }))
      .filter(section => section.claims.length > 0);
  }, [showsTodaysSections, todaysSectionByRow, todaysSections, visibleClaims]);
  const visibleSections = React.useMemo(() => {
    if (!showsSections) return [];
    // Canonical on both sides. The keys are row ids and the lookups are the curator's, which come
    // from the graph — so a raw join dropped any claim whose row geo-chat supplied, which is to say
    // exactly the curated claims with session history.
    const visibleById = new Map(visibleClaims.map(claim => [normId(claim.claim.claim_entity_id), claim]));

    return recommendedSections
      .map(section => ({
        ...section,
        claims: section.claimIds
          .map(claimId => visibleById.get(normId(claimId)))
          .filter((claim): claim is DebateRematchClaim => claim !== undefined),
      }))
      .filter(section => section.claims.length > 0);
  }, [recommendedSections, showsSections, visibleClaims]);

  // `debate.claims_changed` is delivered per space, and it is what turns the opponent's new
  // response into a refresh of this page rather than something the poll finds up to twenty seconds
  // later. So hold a scope on every space the picker could see one land in:
  //
  // - every space any of the three lists shows, not just the tab in front of the viewer. Keyed on
  //   the visible tab alone, switching tabs dropped the scopes the other lists depend on.
  // - both participants' personal spaces, whether or not a claim from them is listed yet. A
  //   debater's own claims live there, and the tab starts empty precisely in the case this is
  //   about — the opponent taking their *first* position — so there would be no claim to derive the
  //   scope from at the moment it matters.
  const scopedSpaceIds = React.useMemo(() => {
    // Deduplicated canonically, but subscribed to in a real spelling. A row carries whichever
    // spelling its source used, so the same space reached through two sources — the graph's bare
    // hex from a Related row, geo-chat's UUID from a participant — counted as two and was
    // subscribed to twice, which is two scopes and two deliveries of every event on it.
    //
    // geo-chat's spelling wins where both are seen, since geo-chat is what the scope is opened
    // against: the participants are added last and overwrite.
    const byCanonical = new Map<string, string>();
    // Related included since GEO-2758. It is a visible source like the others, so without its
    // spaces here a claim reachable only through Related holds no `claims_changed` subscription and
    // the opponent's moves on the tab in front of the viewer wait for the next poll.
    // The whole lists, already-debated rows included: those are still on screen, under their own
    // heading, and can still be requested.
    for (const claim of [
      ...opponentClaimsListed,
      ...viewerClaimsListed,
      ...curatedClaimsListed,
      ...taggedClaimsListed,
      ...relatedClaimsListed,
      ...debateItems.map(item => item.row),
      ...todaysClaimsListed,
      ...lobbyClaimsListed,
    ])
      byCanonical.set(normId(claim.claim.space_id), claim.claim.space_id);
    for (const participant of participants)
      byCanonical.set(normId(participant.profile_space_id), participant.profile_space_id);
    return [...byCanonical.values()].sort((a, b) => a.localeCompare(b));
  }, [
    curatedClaimsListed,
    taggedClaimsListed,
    opponentClaimsListed,
    viewerClaimsListed,
    relatedClaimsListed,
    debateItems,
    todaysClaimsListed,
    lobbyClaimsListed,
    participants,
  ]);
  useDebateGatewaySpaceScopes(scopedSpaceIds, geoChatAuthenticated && scopedSpaceIds.length > 0);

  // Readiness is reported by the card. geo-chat now carries it on the rematch claims
  // response itself; the per-space debate-claims endpoint is the fallback for a backend that
  // predates that, and it costs one query per space on screen.
  const claimsOnScreen = React.useMemo(() => [...claims, ...debatedClaims], [claims, debatedClaims]);
  const { byClaimId: readinessByClaimId } = useClaimReadinessByClaimId({
    claims: claimsOnScreen,
    unresolved:
      tab === 'lobby'
        ? lobbyClaimsQuery.isLoading || Boolean(lobbyClaimsQuery.error)
        : tab === 'todays'
          ? todaysClaimsQuery.isLoading || Boolean(todaysClaimsQuery.error)
          : tab === 'opponent' || tab === 'matches'
            ? opponentClaimsQuery.isLoading || Boolean(opponentClaimsQuery.error)
            : tab === 'debate'
              ? debateRowsQuery.isLoading || Boolean(debateRowsQuery.error)
              : source === 'mine'
                ? viewerClaimsQuery.isLoading || Boolean(viewerClaimsQuery.error)
                : source === 'all'
                  ? taggedClaimsQuery.isLoading || Boolean(taggedClaimsQuery.error)
                  : curatedClaimsQuery.isLoading || Boolean(curatedClaimsQuery.error),
  });

  // A room's session carries geo-chat's `debates` sentinel rather than a space and the debate route
  // 404s on it; the claim carries the real one. Keyed by session, which this component is reused
  // across rather than remounted for.
  const requestSpaceRef = React.useRef<{ sessionId: string; spaceId: string } | null>(null);
  const requestSpaceId = session?.request?.claim.space_id ?? null;
  if (session && requestSpaceId) requestSpaceRef.current = { sessionId: session.id, spaceId: requestSpaceId };

  /** The converted debate this page has started walking into, so the effect below walks once. */
  const enteringConvertedDebateRef = React.useRef<string | null>(null);
  /** Set when another of the viewer's tabs took the converted debate (GEO-3149). */
  const [convertedElsewhere, setConvertedElsewhere] = React.useState<{
    debateId: string;
    spaceId: string;
    path: string;
  } | null>(null);

  /**
   * The session is over and this page is about to navigate away — whoever ended it.
   *
   * Leaving is not the only way out: the other person leaving ends the session too, and so does a
   * request being accepted or the browsing window lapsing. All of them land here as a status the
   * effect below redirects on, and in the render before that redirect the header must not start
   * rebuilding itself for a page nobody will see.
   *
   * `inDebateRoom` is the exception, and it is about the navigating rather than the ending: in a
   * room an expired session is rejoined in place (see the effect), so the page stays. Freezing the
   * header there would hold it frozen over a session that is coming back, which is the one thing
   * this flag must never outlive. A room's own Leave is a `router.push` with no mutation behind
   * it, so there is no window to hold open either. Converted is not excepted — that redirects out
   * of a room as much as into one.
   */
  const sessionEnded =
    session !== null &&
    ((session.status === 'converted' && Boolean(session.converted_debate_id)) ||
      ((session.status === 'ended' || session.status === 'expired') && !inDebateRoom));

  React.useEffect(() => {
    if (!session) return;
    if (session.status === 'browsing' || session.status === 'request_pending') {
      sessionSeenLiveRef.current = session.id;
    }
    if (session.status === 'converted' && session.converted_debate_id) {
      // The requester walks into the room the same way the accepter does, and without the intent
      // `DebateCoordinator` reads the walk as an unannounced debate and reopens the dialog.
      const remembered = requestSpaceRef.current?.sessionId === session.id ? requestSpaceRef.current.spaceId : null;
      const spaceId = validateSpaceId(session.source_space_id) ? session.source_space_id : remembered;
      if (!spaceId) return;
      const debateId = session.converted_debate_id;

      carryJoinIntentIntoDebate(session.id, debateId);
      if (enteringConvertedDebateRef.current === debateId) return;
      enteringConvertedDebateRef.current = debateId;
      const path = `/space/${spaceId}/debates/${debateId}`;
      // GEO-3149. Every tab on this picker sees the conversion at once. Only the one the viewer is
      // looking at walks into the room; the rest say where the debate went and offer the way in.
      void claimDebateEntry(debateRoomClaimKey(debateId)).then(go => {
        if (!go) {
          setConvertedElsewhere({ debateId, spaceId, path });
          return;
        }
        markEnteringDebate(debateId);
        router.replace(path);
      });
    } else if (session.status === 'ended' || session.status === 'expired') {
      // Never out of a room: geo-chat expires a `browsing` session once either party has been
      // offline 90 seconds, which is what waiting for someone looks like.
      if (!inDebateRoom) {
        // Before the way out, once: activity still reading it as browsing would route straight back
        // in (GEO-3342). Leaving through the button has already done this and started the exit.
        if (!exitStartedRef.current) forgetEndedRematch(session);
        // Announce 'opponent left' (via the notice atom, shown by DebateCoordinator) unless the
        // viewer left themselves: `returnFromSession` runs on their own Leave too, which sets
        // `leaveRequestedRef`, and the local mark outlives the ref when Back remounts the page into
        // the session they ended. Both terminal statuses count — a tab the opponent closed surfaces
        // as `expired` after ~90 seconds, not `ended`. Only for a session this mount saw live, and
        // not when the browsing window ran out with both people still here.
        if (
          sessionSeenLiveRef.current === session.id &&
          !rematchBrowsingWindowLapsed(session) &&
          !leaveRequestedRef.current &&
          !didLocallyLeaveRematch(session.id)
        ) {
          setOpponentLeftNotice(true);
        }
        returnFromSession(session);
      }
      // geo-chat replaces a finished room session on the next join, which someone who never left
      // would not otherwise send. Once per session, so a refusal cannot loop.
      else if (roomRejoin && rejoinedForRef.current !== session.id) {
        const sessionId = session.id;
        rejoinedForRef.current = sessionId;
        void roomRejoin().then(joined => {
          if (joined) return;
          const failures = rejoinFailuresRef.current;
          const count = failures.sessionId === sessionId ? failures.count + 1 : 1;
          rejoinFailuresRef.current = { sessionId, count };
          if (count >= ROOM_REJOIN_ATTEMPTS) return;
          setTimeout(() => {
            if (rejoinedForRef.current !== sessionId) return;
            rejoinedForRef.current = null;
            setRejoinRetry(tick => tick + 1);
          }, ROOM_REJOIN_RETRY_MS);
        });
      }
    }
  }, [
    forgetEndedRematch,
    inDebateRoom,
    rejoinRetry,
    returnFromSession,
    roomRejoin,
    router,
    session,
    setOpponentLeftNotice,
  ]);

  const [confirmingLeave, setConfirmingLeave] = React.useState(false);
  const leaveButtonRef = React.useRef<HTMLButtonElement>(null);
  // GEO-3428: out of a scheduled room onto the People tab, who is free to debate now, rather than
  // Explore: someone giving up on a no-show still came to debate.
  // Marked here, not in `leave`: a cancelled confirmation must not read as having left.
  const leaveRoom = () => {
    markLocalRematchLeave(sessionId);
    router.push(toDebatesPanel({ tab: 'people' }));
  };

  // Once confirming no longer applies (they left, never came, or presence dropped), the request is
  // dropped too, so the dialog cannot reopen by itself when presence comes back.
  const leaveNeedsConfirm = roomLeaveNeedsConfirm(roomPresence?.state);
  React.useEffect(() => {
    if (!leaveNeedsConfirm) setConfirmingLeave(false);
  }, [leaveNeedsConfirm]);

  const leave = () => {
    // `leaveDebateRematch` ends the session for *both* people and puts both on a cooldown. In a
    // room that is the wrong verb: leaving is per person and the room stays open to come back to,
    // so this walks out and lets `useRoomPresence` report the departure on unmount.
    if (inDebateRoom) {
      // GEO-3433: asked first while the other person is on their way or here.
      if (leaveNeedsConfirm) setConfirmingLeave(true);
      else leaveRoom();
      return;
    }
    // Durable so a Back-remount into the ended session doesn't read the viewer's own Leave as the
    // opponent leaving; cleared again if the leave request fails.
    markLocalRematchLeave(sessionId);
    leaveRequestedRef.current = true;
    leaveSession.mutate(undefined, {
      onSuccess: returnFromSession,
      onError: () => {
        leaveRequestedRef.current = false;
        unmarkLocalRematchLeave(sessionId);
      },
    });
  };

  useLeaveRematchOnExit({
    sessionId,
    session,
    leave: () => leaveSession.mutate(),
    exiting: () => exitStartedRef.current || leaveRequestedRef.current,
  });

  const [closedSections, setClosedSections] = React.useState<ReadonlySet<string>>(() => new Set());
  const reportSectionOpen = React.useCallback((sectionId: string, open: boolean) => {
    setClosedSections(current => {
      if (current.has(sectionId) === !open) return current;
      const next = new Set(current);
      if (open) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  }, []);

  /** The last request failure, and whether the claim it was sent for is still on screen. */
  const requestError = createRequest.error instanceof Error ? createRequest.error.message : null;
  // Only while the claim is still rejected, as in the panel's end slot.
  const restoreErrorFor = (claim: DebateRematchClaim) =>
    restoreClaim.error instanceof Error &&
    isRematchClaimRejected(session, claim.claim.claim_entity_id, claim.recently_rejected) &&
    restoreClaim.variables &&
    idEquals(restoreClaim.variables.claimId, claim.claim.claim_entity_id)
      ? restoreClaim.error.message
      : null;
  const requestErrorTarget = requestError ? createRequest.variables : undefined;
  // Compared canonically: the error carries whichever spelling the failed request used, and the row
  // carries this page's.
  const hasRequestTarget = (claim: DebateRematchClaim) =>
    requestErrorTarget != null &&
    idEquals(claim.claim.claim_entity_id, requestErrorTarget.claim_id) &&
    idEquals(claim.claim.space_id, requestErrorTarget.source_space_id);
  const requestErrorHasCard =
    requestErrorTarget !== undefined &&
    ((!closedSections.has(ALREADY_DEBATED_SECTION) && visibleDebatedClaims.some(hasRequestTarget)) ||
      (showsSections
        ? visibleSections.some(
            section => !closedSections.has(recommendedSectionKey(section.id)) && section.claims.some(hasRequestTarget)
          )
        : showsTodaysSections
          ? visibleTodaysSections.some(
              section =>
                todaysSectionsOpen.isOpen(section.key, section.defaultOpen) && section.claims.some(hasRequestTarget)
            )
          : visibleClaims.some(hasRequestTarget)));

  const setTopicPicked = (topicId: string) => setTopicIds(current => toggleId(current, topicId));
  // GEO-3495. The list on screen, as card impressions, requests and filter choices name it.
  const listId = PICKER_TAB_LIST_IDS[tab];
  const recordFilter = useRecordClaimFilter('debate_matchmaking', { rematch_session_id: sessionId });

  /**
   * How many distinct claims the filters leave listed: the tagged query's own total, or the narrowed
   * rows. Not the space counts added up, which a claim tagged in two spaces is counted twice in — so
   * a space or topic every claim carries would still read as narrowing. Zero while it loads, which
   * the rule below reads as unknown.
   */
  const listedCount = narrowedFacetClaims === null ? (taggedTotalCount ?? 0) : narrowedFacetClaims.length;
  /**
   * Whether the search box has text. The row holds still while it does: each keystroke would
   * otherwise take pills away and bring them back, and the filters would jump under the reader.
   */
  const typing = search.trim().length > 0;

  // Names and pictures for the space pills. The browse sidebar already holds most of them.
  const facetSpaceIds = React.useMemo(() => facetSpaces.map(space => space.id), [facetSpaces]);
  const { labelsById: spaceLabelsById, isLoading: spaceLabelsLoading } = useSpaceLabels(facetSpaceIds);

  /**
   * GEO-3223. Spaces and topics as one row of pills, under the topic menu's rules: spaces first,
   * then topics, each with its picks first in the order they were picked, then by count. A space or topic every listed claim is in narrows
   * nothing, so it is left out; that is also what hides the spaces when every claim is in one.
   */
  const pillOptions = React.useMemo<FacetPillOption[]>(() => {
    const keep = <T extends { id: string; count: number }>(options: T[], picked: string[]) =>
      typing ? options : narrowingOptions(options, listedCount, picked);
    const spaces = keep(facetSpaces, spaceIds).map(space => {
      const label = spaceLabel(spaceLabelsById, space.id);
      return {
        kind: 'space' as const,
        id: space.id,
        name: label?.name ?? (spaceLabelsLoading ? null : 'Space'),
        image: label?.image ?? null,
        count: space.count,
      };
    });
    const topics = keep(facetTopics, topicIds).map(topic => ({
      kind: 'topic' as const,
      id: topic.id,
      name: topic.name,
      count: topic.count,
    }));
    // Every space before any topic: there are few of them and they are the coarsest cut, so they
    // lead whatever their counts. Each kind keeps the menu's order within it.
    return [...orderFacetOptions(spaces, spaceIds), ...orderFacetOptions(topics, topicIds)];
  }, [facetSpaces, facetTopics, listedCount, spaceIds, spaceLabelsById, spaceLabelsLoading, topicIds, typing]);
  const pickedFilterIds = React.useMemo(() => [...spaceIds, ...topicIds], [spaceIds, topicIds]);

  /**
   * The topics the search box suggests: named by the text, counted under the space and topic filters
   * but not the search, so a topic no text match carries can still be offered.
   *
   * Explore counts them on the server (`unsearchedTaggedTopics`); the other lists count their own
   * rows, and there the total is known too, so a topic every row carries is not offered.
   */
  const unsearchedFacetClaims = React.useMemo(
    () => (graphFiltered ? null : facetClaims.filter(claim => passesSpace(claim) && passesTopics(claim))),
    [facetClaims, graphFiltered, passesSpace, passesTopics]
  );
  const suggestionSource = React.useMemo(
    () => (unsearchedFacetClaims === null ? unsearchedTaggedTopics.topics : countRowTopics(unsearchedFacetClaims)),
    [countRowTopics, unsearchedFacetClaims, unsearchedTaggedTopics.topics]
  );
  const suggestedTopics = searchOnly
    ? NO_TOPIC_SUGGESTIONS
    : topicSuggestions(suggestionSource, search, topicIds, unsearchedFacetClaims?.length ?? 0);

  /**
   * Under a claim the search reached through a topic rather than its own text, which topic it was —
   * otherwise "nuclear" lists a claim that never says the word, and it reads as a mistake.
   */
  const topicMatchCaptionFor = (claim: DebateRematchClaim) => {
    if (!debouncedSearch || claimTextMatches(claim, debouncedSearch)) return null;
    const matched = searchTopicsOn(claim);
    return matched.length > 0 ? <TopicMatchCaption names={matched.map(topic => topic.name ?? 'Topic')} /> : null;
  };

  // Only the browsed source waits on geo-chat. The other two build their facets from
  // entities already in hand, so their counts are never behind the *selection*, and a
  // skeleton there would be describing a wait that isn't happening.
  //
  // Search is not like that: every source filters its rows by `debouncedSearch`, so
  // while the box is unsettled the counts describe the pre-typing query wherever they
  // came from. That window is ungated for the same reason the others are gated.
  // Not only the search since GEO-2798. That was true while the menus were built from
  // claims already in hand — a tick was answered on the same render, with no request
  // behind it. The tagged sources' menus are their own server requests now, and
  // `keepPreviousData` deliberately holds the previous filter's numbers rather than
  // blinking, so without this they read as current for a debounce plus a request.
  const filterCountsPending =
    searchSettling || (graphFiltered && (topicsSettling || !taggedTopicFacet.settled || !taggedSpaceFacet.settled));

  // Explore's alone, and it has to say so rather than falling through: `hidesAnswered`
  // is gated on that tab, so anywhere else the switch would draw a control that could
  // not change a single row under it. Never on "My positions", which is the backlog it
  // hides. The opponent's tab lost its "Matches only" switch to the Matches tab. A search-only
  // list has none.
  const listSwitch = searchOnly ? null : tab === 'explore' ? (
    <HideMyPositionsSwitch analyticsSurface="rematch" checked={hideMyPositions} onChange={setHideMyPositions} />
  ) : tab === 'opponent' ? (
    <HideAgreedSwitch analyticsSurface="rematch" checked={hideAgreed} onChange={setHideAgreed} />
  ) : null;

  // Only where a curator has made a page for this pairing. Without one there is a single option, and
  // a menu of one is a control that cannot do anything.
  const sourceMenu =
    tab === 'explore' && offersSourceMenu ? (
      <HubFilterMenu
        label={CLAIMS_SOURCE_LABELS[source === 'mine' ? 'all' : source]}
        analytics={{ name: 'Claims source', surface: 'rematch' }}
        options={sourceOptions}
        value={source === 'mine' ? 'all' : source}
        onChange={next => {
          if (next !== source) recordFilter(listId, { kind: 'claims_source', value: next });
          setChosenSource(next);
        }}
      />
    ) : null;

  /**
   * On "From this debate", who said the claim — the one thing that tab knows that a row does not.
   * Drawn in the card's meta row beside the space (GEO-3312), not as a caption under it.
   */
  const debateSaidByFor = (claim: DebateRematchClaim) => {
    if (tab !== 'debate') return null;
    const extracted = debateItemByClaimId.get(normId(claim.claim.claim_entity_id));
    if (!extracted) return null;
    const speaker = debateSpeakerOf(extracted);
    return speaker ? `Said by ${speaker}` : 'Said in this debate';
  };

  useRegisterRematchPanelContext({
    sessionId,
    session,
    currentUserId,
    opponentPresent: !inDebateRoom || (roomPresence?.opponentPresent ?? false),
    canPublishDebateIn,
    createRequest,
  });

  // GEO-3495. Each card's 1-based place in its list, counted down the list as drawn: across sections
  // and rounds, and on into the already-debated fold below.
  const cardScope = { rematch_session_id: sessionId, ...(debouncedSearch ? { list_searched: true } : {}) };
  const todaysScopeByRow = React.useMemo(
    () => new Map(todaysItems.map(item => [claimRowKey(item.row), item.scope])),
    [todaysItems]
  );
  /**
   * GEO-3733. The agenda attribution for a card on Matches or either positions tab, which agenda-only
   * are all agenda claims. Without it their picks and impressions read as off-agenda in the
   * warehouse's `on_agenda` measures, which is what this change moves.
   *
   * The Today's claims card's own scope wherever that tab lists the claim, so a claim on two spaces'
   * agendas is credited to the same one on every tab. Otherwise (a space this pair cannot publish in,
   * or an Earlier this week claim Today's folds away) its first listing in the unscoped agendas,
   * current sections ahead of Earlier this week. Empty with the switch off, where those tabs list
   * more than agenda claims.
   */
  const agendaScopeByClaim = React.useMemo(() => {
    if (!AGENDA_ONLY_PICKER) return new Map<string, TodaysCardScope>();
    return agendaScopeIndex(
      todaysAgendasQuery.agendasIn(() => true),
      claimId => todaysCountsByClaim?.get(claimId),
      todaysItems.map(item => [item.row.claim.claim_entity_id, item.scope] as const)
    );
  }, [todaysAgendasQuery, todaysCountsByClaim, todaysItems]);
  const renderClaimCard = (claim: DebateRematchClaim, position: number, previouslyDebated = false) => {
    const saidBy = debateSaidByFor(claim);
    return (
      <DebateClaimCardSurface
        key={claim.claim.claim_entity_id}
        claimId={claim.claim.claim_entity_id}
        listId={listId}
        position={position}
        scope={{
          ...cardScope,
          ...(tab === 'todays'
            ? todaysScopeByRow.get(claimRowKey(claim))
            : agendaScopeByClaim.get(normId(claim.claim.claim_entity_id))),
        }}
      >
        <RematchClaimCard
          // The list can hold an older row while new claims hydrate. Its content stays visible,
          // but both the opponent label and the request control need the latest participant sides.
          claim={withCurrentPositions(claim)}
          previouslyDebated={previouslyDebated}
          context={saidBy ? null : topicMatchCaptionFor(claim)}
          headerMeta={
            saidBy ??
            (tab === 'matches' && matchArrivals.newKeys.has(claimRowKey(claim)) ? (
              <NewArrivalTag onSeen={() => matchArrivals.dismiss(claimRowKey(claim))} />
            ) : null)
          }
          session={session}
          currentUserId={currentUserId}
          opponent={remoteParticipant}
          opponentPositionKnown={!positions.isLoading && !positions.isPlaceholderData && !positions.error}
          chatPosition={chatPositionFor(claim.claim.claim_entity_id, claim.claim.space_id)}
          readiness={readinessByClaimId.get(normId(claim.claim.claim_entity_id)) ?? null}
          onRequest={() => {
            matchArrivals.dismiss(claimRowKey(claim));
            createRequest.mutate({
              source_space_id: claim.claim.space_id,
              claim_id: claim.claim.claim_entity_id,
              format_id: defaultDebateFormatId,
            });
          }}
          busy={createRequest.isPending || session?.status === 'request_pending'}
          // Associate the shared mutation error with the claim that initiated it.
          requestError={hasRequestTarget(claim) ? requestError : restoreErrorFor(claim)}
          onRestore={rejectedClaimId => {
            if (session) restoreClaim.mutate({ sessionId: session.id, claimId: rejectedClaimId });
          }}
          restoring={restoreClaim.isPending}
        />
      </DebateClaimCardSurface>
    );
  };

  /**
   * "From this debate" as the debate ran: grouped by round, in the order each claim was said
   * (GEO-3312). Rows come from `visibleClaims`, so search and the already-debated fold apply exactly
   * as on every other tab, and a round left with nothing is not drawn.
   */
  const visibleClaimKeys = new Set(visibleClaims.map(claim => normId(claim.claim.claim_entity_id)));
  const visibleDebateItems =
    tab === 'debate' ? debateItems.filter(item => visibleClaimKeys.has(normId(item.row.claim.claim_entity_id))) : [];
  const visibleDebateRounds =
    tab === 'debate'
      ? groupFromThisDebateByRound(visibleDebateItems, item => item.claim, {
          roomTurnCount: debateRoomTurnCount,
          extractedTurnCount: debateExtractedTurnCount,
          numberedOnly: debateRoundsNumberedOnly,
        })
      : [];
  const visibleCount = tab === 'debate' ? visibleDebateItems.length : visibleClaims.length;
  // GEO-3495. Where each section and round starts in the list's numbering, and where the fold does.
  const sectionOffsets = sectionStartOffsets(visibleSections.map(section => section.claims.length));
  const roundOffsets = sectionStartOffsets(visibleDebateRounds.map(round => round.items.length));
  const todaysSectionOffsets = sectionStartOffsets(visibleTodaysSections.map(section => section.claims.length));
  const foldOffset = showsSections
    ? visibleSections.reduce((total, section) => total + section.claims.length, 0)
    : visibleCount;
  const opponentNoteShown = activeTab === 'opponent' && !tabIsLoading && visibleCount > 0;

  /**
   * GEO-3148. The strip, left to right in the order the pair land on them, so wherever they land the
   * tabs before it are the ones that had nothing; My positions, never landed on, comes last. A list,
   * as the hub's is, so a tab is its label and its count and nothing else to keep in step.
   */
  const pickerTabs: PickerTabSpec[] = [
    // GEO-3995. First, as it is first to land on; only while the lobby is open and has a claim here.
    ...(lobbyOffered
      ? [
          {
            id: 'lobby',
            label: 'From the lobby',
            count: {
              value: lobbyClaims.length,
              pending: lobbyTabPending,
              pendingLabel: 'Counting claims from the lobby',
            },
          } satisfies PickerTabSpec,
        ]
      : []),
    ...(todaysOffered
      ? [
          {
            id: 'todays',
            label: 'Today’s claims',
            count: {
              value: todaysClaims.length,
              pending: todaysClaims.length === 0 && todaysSettling,
              pendingLabel: 'Counting today’s claims',
            },
          } satisfies PickerTabSpec,
        ]
      : []),
    {
      id: 'matches',
      label: 'Matches',
      count: { value: matchClaims.length, pending: opponentCountPending, pendingLabel: 'Counting matches' },
    },
    // Hidden by default; the shared flag gates both this slot and its data requests (GEO-3585).
    ...(debateOffered
      ? [
          {
            id: 'debate',
            label: 'From this debate',
            count: {
              value: debateClaimCount,
              pending: debateCountPending,
              pendingLabel: 'Counting claims from this debate',
            },
          } satisfies PickerTabSpec,
        ]
      : []),
    // No count: the list is capped at 25, so a number would mostly report the cap. Drawn while its
    // rows are still out — see `relatedOffered` for why the slot is held rather than filled late.
    ...(relatedOffered ? [{ id: 'related', label: 'Related' } satisfies PickerTabSpec] : []),
    // "Their positions" rather than "Lobby": the hub's Lobby is who is around to debate, and this is
    // what one person has taken a side on. The header says whose room it is, so no name is needed.
    {
      id: 'opponent',
      label: 'Their positions',
      count: { value: opponentPositionCount, pending: opponentCountPending, pendingLabel: 'Counting positions' },
    },
    // The whole catalogue, and the last place the pair can land. Agenda-only, the agendas' claims
    // (GEO-3775).
    { id: 'explore', label: 'Explore' },
    // The viewer's own backlog, promoted out of Explore's source menu the way GEO-2863 promoted the
    // hub's, and named for whose it is now that it sits beside theirs.
    {
      id: 'positions',
      label: 'My positions',
      count: { value: viewerPositionCount, pending: viewerCountPending, pendingLabel: 'Counting your positions' },
    },
  ];

  /** Where an empty Matches or Their positions sends the pair: the catalogue, or agenda-only, Today's claims. */
  const seeTodaysOrExplore = AGENDA_ONLY_PICKER
    ? { label: 'See today’s claims', onClick: () => setTab('todays') }
    : exploreClaimsAction(setTab);

  const pendingRequest = session?.status === 'request_pending' ? session.request : null;
  const incomingRequest = pendingRequest?.recipient_user_id === currentUserId ? pendingRequest : null;
  // The other side of the same pending request: the viewer asked, and is waiting to hear back.
  const outboundRequest = pendingRequest?.requester_user_id === currentUserId ? pendingRequest : null;
  const incomingRequestParticipants =
    incomingRequest && session
      ? session.participants.map(participant => {
          const requester = participant.user_id === incomingRequest.requester_user_id;
          const position = requester ? incomingRequest.requester_position : incomingRequest.recipient_position;
          return {
            ...participant,
            position,
            // Our word, not the request's. geo-chat labels the sides of a claim it still calls
            // factual "Verify" and "Dispute", and this pair sits beside pills that can only
            // publish an Agree — see `positionSummariesFromCounts`.
            position_label: responsePositionLabel(position),
          };
        })
      : [];

  if (convertedElsewhere) {
    return (
      <DebateOpenElsewhereScreen
        claim={session?.request?.claim.claim}
        onOpenHere={() => {
          markEnteringDebate(convertedElsewhere.debateId);
          router.replace(convertedElsewhere.path);
        }}
        // Not `back()`: behind this page is usually the room the session came from, which would
        // only offer the same way in again.
        onGoBack={() => router.replace(`/space/${convertedElsewhere.spaceId}/debates`)}
      />
    );
  }

  // GEO-3301. A word rather than the arrow it used to be: people did not read the icon as a way out,
  // and with the "Debate again?" step gone this is the only one the pair have. The design system's
  // secondary pill, so it reads as a plain action beside the dark Request debate buttons.
  const leaveButton = (
    <SmallButton
      ref={leaveButtonRef}
      type="button"
      onClick={leave}
      disabled={leaveSession.isPending}
      {...debateActionAnalyticsAttributes('rematch', returnsToLobby && !inDebateRoom ? 'Back to lobby' : 'Leave')}
      className={cx(PILL_BUTTON_SECONDARY_CLASS_NAME, 'max-[767px]:h-11')}
    >
      {returnsToLobby && !inDebateRoom ? 'Back to lobby' : 'Leave'}
    </SmallButton>
  );

  return (
    // Below the entity side panel (z-200) on purpose: a claim opens there rather than navigating,
    // and the panel has to land on top. Still above the navbar (z-60) and the app's z-100 band, so
    // the session keeps the screen to itself.
    // `overflow-x-hidden` is load-bearing, not tidying: CSS computes the other axis to `auto` as
    // soon as one of them isn't `visible`, so `overflow-y-auto` alone left this layer horizontally
    // scrollable. Anything wider than the viewport — the tab strip, on a phone — panned the whole
    // screen sideways instead of scrolling itself.
    <div data-rematch-scroll className="fixed inset-0 z-[150] overflow-x-hidden overflow-y-auto bg-white text-text">
      <main className="mx-auto min-h-dvh w-full max-w-[820px] px-5 pt-8 pb-8 mobile:px-4 mobile:pt-4">
        {/* The full video cards scroll with the page. Keeping one layout avoids a reformat
            or animation at a scroll threshold. Tabs and filters remain sticky below them. */}
        <section aria-label="Participants" data-testid="rematch-participant-header">
          {/* The display name only: `remoteName` falls back to a raw id, which reads badly in
              "Waiting for …", and the pill has its own fallback. */}
          {roomPresence && (
            <DebateRoomPresenceIndicator
              presence={roomPresence}
              opponentName={remoteParticipant?.display_name || undefined}
            />
          )}
          {/* GEO-3428: what the waiting debater can know about the other, Nudge, and the way out. */}
          {inDebateRoom && (
            <RoomWaitingStatus
              opponentName={firstName(remoteParticipant?.display_name) ?? UNNAMED_OPPONENT}
              viewerName={firstName(localParticipant?.display_name) ?? null}
            />
          )}
          <h1 className="sr-only">Pick a claim to debate</h1>
          {/* GEO-2992: the pair, at the top of the column the viewer is already reading. This is
              where the unmute control lives now — the 200px dock it replaced was pinned to the
              bottom-right corner of the viewport, outside the column, and people were not finding
              it. */}
          {/* Leave rides in the header rather than at the end of the tab row: it belongs to you,
              so it sits in your card, opposite "View profile" on theirs. That leaves the tab strip
              the full width it was sharing.

              Drawn either way, because this page is a `fixed inset-0` layer over the whole app and
              this button is the only way off it. Signed out, mid identity exchange, or on a failed
              session lookup there is no pair to draw — and a picker with no exit is worse than one
              with no header. */}
          {/* One stack, so the publishing row sits the header's own 12px under the pair and its
              notices, and takes no space at all when there is nothing to draw. */}
          <div className="mb-4 flex flex-col gap-3 max-[767px]:mb-1">
            {session && currentUserId ? (
              <RematchVoiceHeader
                session={session}
                currentUserId={currentUserId}
                leaveAction={leaveButton}
                // `isSuccess` as well as `isPending`: the session is ended the moment the mutation
                // answers, and the redirect lands a beat later. That gap is the whole window in
                // which the controls used to vanish. `sessionEnded` covers the same window when it
                // was the other person who left, which reaches this page as a status change with no
                // mutation of ours behind it.
                exiting={leaveSession.isPending || leaveSession.isSuccess || sessionEnded}
                // GEO-3427: in their empty video slot, where the viewer is waiting for them.
                opponentWaiting={
                  roomPresence?.opponentLate && roomPresence.opponentUserId ? (
                    <RoomLateNotice
                      late={roomPresence.opponentLate}
                      opponentName={remoteParticipant?.display_name || UNNAMED_OPPONENT}
                      opponentUserId={roomPresence.opponentUserId}
                    />
                  ) : null
                }
              />
            ) : (
              <div className="flex justify-end">{leaveButton}</div>
            )}
            {/* GEO-3301. The pair arrive straight from the debate, so the recording it left behind
                comes with them under the pair. A session from a profile challenge has no debate. */}
            {sourceDebateQuery.data && currentUserId ? (
              <RematchPublishCard
                // Per debate: a dismissal belongs to the one it was about, not the next session's.
                key={sourceDebateQuery.data.id}
                debate={sourceDebateQuery.data}
                currentUserId={currentUserId}
                opponentName={remoteFirstName}
              />
            ) : null}
          </div>
        </section>
        <div
          role="group"
          aria-label="Claim picker filters"
          className="sticky top-0 z-20 -mx-5 bg-white px-5 pt-3 pb-3 mobile:-mx-4 mobile:px-4"
        >
          <header className="mb-4">
            <ScrollableTabRow activeKey={activeTab} analyticsLabelPrefix="Debate rematch" className="gap-6">
              {pickerTabs.map(spec => (
                <TabButton
                  key={spec.id}
                  label={spec.label}
                  count={spec.count}
                  active={activeTab === spec.id}
                  onClick={() => {
                    // Only from a list on screen: before the landing there is none, only the skeleton.
                    if (activeTab !== null && spec.id !== activeTab)
                      recordFilter(PICKER_TAB_LIST_IDS[activeTab], {
                        kind: 'tab',
                        value: PICKER_TAB_LIST_IDS[spec.id],
                      });
                    setTab(spec.id);
                  }}
                />
              ))}
            </ScrollableTabRow>
          </header>

          <div className="flex flex-col gap-3">
            {/* Pinned above the filters and the search box, where the hub's claims tab keeps it —
                and inside the sticky block rather than over it, because two stickies would both
                claim `top-0` and overlap. A request sent from here otherwise left no trace on the
                surface that sent it: the claim card looks exactly as it did before. */}
            {outboundRequest && currentUserId ? (
              <RematchRequestCard request={outboundRequest} participants={participants} currentUserId={currentUserId} />
            ) : null}

            {searchOnly ? null : (
              // GEO-3223: the two menus are one row of pills, so the spaces and topics are on
              // screen to be picked rather than behind "Any space" and "Any topic".
              // The source menu keeps a row of its own beneath it; the list's switch moves under
              // the search box.
              <div className="flex flex-col gap-2">
                {pillOptions.length > 0 ? (
                  <FacetFilterPills
                    analyticsSurface="rematch"
                    options={pillOptions}
                    pickedIds={pickedFilterIds}
                    onToggle={option => {
                      recordFilter(listId, {
                        kind: option.kind,
                        value: option.id,
                        selected: !hasId(pickedFilterIds, option.id),
                      });
                      if (option.kind === 'space') onSpaceToggle(option.id);
                      else setTopicPicked(option.id);
                    }}
                    onClear={() => {
                      recordFilter(listId, { kind: 'filters', value: 'all' });
                      onSpacesClear();
                      setTopicIds([]);
                    }}
                    countsPending={filterCountsPending}
                  />
                ) : null}
                {sourceMenu ? <div className="flex flex-wrap items-center gap-2">{sourceMenu}</div> : null}
              </div>
            )}
            <Input
              data-rematch-search
              withSearchIcon
              value={search}
              onChange={event => setSearch(event.currentTarget.value)}
              placeholder={searchOnly ? 'Search claims' : 'Search claims and topics'}
              aria-label={searchOnly ? 'Search claims' : 'Search claims and topics'}
            />
            <TopicSearchSuggestions
              analyticsSurface="rematch"
              query={search}
              topics={suggestedTopics}
              onPick={topicId => {
                if (!topicIds.includes(topicId))
                  recordFilter(listId, { kind: 'topic', value: topicId, selected: true });
                setTopicIds(current => (current.includes(topicId) ? current : [...current, topicId]));
                setSearch('');
              }}
            />
          </div>
          {tab === 'matches' && !landingPending ? (
            <NewArrivalsPill count={matchArrivals.waitingCount} onClick={arrivalHold.scrollToTop} />
          ) : null}
        </div>

        {/* A request error belongs on the card it was sent from; this line is the fallback for when
            that card is no longer drawn — a tab swap, a search, a filter. Losing the message because
            the list moved underneath it is how the failure read as silence (GEO-2807). */}
        {leaveSession.error instanceof Error ? (
          <Text color="red-01" className="mb-4">
            {leaveSession.error.message}
          </Text>
        ) : requestError && !requestErrorHasCard ? (
          <div role="alert" className="mb-4">
            <Text color="red-01">{requestError}</Text>
          </div>
        ) : null}
        {session?.request?.status === 'expired' && session.request.cancellation_reason && (
          <Text color="red-01" className="mb-4">
            {rematchCancellationMessage(session.request.cancellation_reason)}
          </Text>
        )}

        {/* GEO-3148. The one thing this list cannot show by itself: what turns a claim here into a
            match. Only once there are claims to say it about.

            The list's switch shares its line, at the right (GEO-3223): it changes which rows the
            list shows rather than narrowing by a space or topic, so it sits with the list rather
            than with the pills. */}
        {opponentNoteShown || listSwitch ? (
          <div className="mb-3 flex items-center gap-3">
            <div className="min-w-0 flex-1">
              {opponentNoteShown ? (
                <Text as="p" variant="footnote" color="grey-04">
                  Take the other side of one of {remoteFirstName}’s claims to make it a match you can debate.
                </Text>
              ) : null}
            </div>
            {listSwitch}
          </div>
        ) : null}

        <HubQueryState
          analyticsSurface="rematch"
          // Only what the visible tab actually draws from, and only while it has nothing to show.
          // Holding every tab on the slowest query meant the session's own claims — which arrive in
          // one round trip — sat behind a graph-wide scan they don't come from.
          // `stillPaging` is deliberately not in here. A page whose rows the session's own
          // exclusions empty is a thing to say — see `searchingMessage` below — not a skeleton to
          // sit behind while the sentinel fetches the next one.
          isLoading={
            // Before the landing is decided there is no tab to draw, and drawing the stand-in's list
            // would flash a tab nobody landed on.
            landingPending ||
            ((tabIsLoading || answeredHere.isLoading) &&
              (showsSections ? visibleSections.length === 0 : visibleCount === 0))
          }
          error={landingPending ? null : tabError}
          // A failed lookup (a geo-chat 503 on the claims read, say) stays on this page as an error with a
          // way to retry. It never leaves the picker: leaving ends the session for both people.
          onRetry={retryFailedLookups}
          isEmpty={
            showsSections
              ? visibleSections.length === 0
              : showsTodaysSections
                ? visibleTodaysSections.length === 0
                : visibleCount === 0
          }
          emptyMessage={
            stillPaging
              ? searchingMessage
              : collapsedEverything
                ? 'You’ve answered every claim here. Turn off “Hide my positions” to see them, or pick another space or topic.'
                : agreedEverything
                  ? visibleDebatedClaims.length > 0
                    ? `You and ${remoteName} agree on every claim here you haven’t debated. Turn off “Hide agreed” to see them.`
                    : `You and ${remoteName} agree on every claim here. Turn off “Hide agreed” to see them.`
                  : hasFilters
                    ? 'No claims match these filters.'
                    : // Ahead of "already debated every claim": with more still publishing, that is not
                      // yet true, and these may be the ones the pair have not argued.
                      tab === 'debate' && debatePublishingCount > 0
                      ? debatePublishingMessage(debatePublishingCount, false)
                      : claims.length === 0 && debatedClaims.length > 0
                        ? `You and ${remoteName} have already debated every claim here.`
                        : tab === 'matches'
                          ? debatedMatchCount > 0
                            ? `You’ve already debated every claim you and ${remoteName} disagree on. Pick a side on another of their claims to find a new one.`
                            : // GEO-3733: agenda-only, "anything" would deny positions the tab filtered out.
                              opponentHasPositions
                              ? AGENDA_ONLY_PICKER
                                ? `You and ${remoteName} haven’t taken opposite sides on any of today’s claims yet. Pick a side on one of their claims to start a debate.`
                                : `You and ${remoteName} haven’t taken opposite sides on anything yet. Pick a side on one of their claims to start a debate.`
                              : AGENDA_ONLY_PICKER
                                ? `You and ${remoteName} haven’t taken opposite sides on any of today’s claims yet. Once ${remoteName} takes a side on one, take the other to start a debate.`
                                : `You and ${remoteName} haven’t taken opposite sides on anything yet. Once ${remoteName} takes a side on a claim, take the other one to start a debate.`
                          : tab === 'opponent'
                            ? opponentClaims.length > 0
                              ? matchClaims.length > 0
                                ? 'No other positions to show. Check Matches for claims you can debate.'
                                : AGENDA_ONLY_PICKER
                                  ? 'No other positions to show. Pick a side on today’s claims to find something to debate.'
                                  : 'No other positions to show. Explore more claims to find something to debate.'
                              : AGENDA_ONLY_PICKER
                                ? `${remoteName} hasn’t taken a side on any of today’s claims yet. When they do, those claims show up here.`
                                : `${remoteName} hasn’t responded yet. When they do, those claims show up here.`
                            : tab === 'debate'
                              ? debateExtractionRunning
                                ? 'Pulling the claims out of your debate. They appear here as they’re found.'
                                : 'No claims from this debate are left to debate.'
                              : tab === 'lobby'
                                ? // The tab goes when the lobby has nothing; this is every highlight debated
                                  // already or ruled out by this session.
                                  'No claims from the lobby are left to debate.'
                                : tab === 'todays'
                                  ? 'No claims on today’s agendas are left to debate.'
                                  : tab === 'related'
                                    ? // Reachable even though the tab only appears when neighbours were found: every
                                      // one of them can still be ruled out by this session — already debated, or in a
                                      // space that cannot carry a published debate.
                                      'No related claims are left to debate.'
                                    : source === 'recommended'
                                      ? `Nothing recommended for you and ${remoteName} yet.`
                                      : source === 'mine'
                                        ? AGENDA_ONLY_PICKER
                                          ? 'You haven’t taken a position on any of today’s claims yet.'
                                          : 'You haven’t taken a position on any claims yet.'
                                        : AGENDA_ONLY_PICKER
                                          ? 'No other claims on today’s agendas are available to debate yet.'
                                          : 'No other eligible claims are available yet.'
          }
          // Each dead end has its own way out. Ordered by how much the viewer has to give up:
          // clearing their filters, then leaving the tab or the source they picked.
          emptyAction={
            stillPaging
              ? undefined
              : collapsedEverything
                ? { label: 'Show my positions', onClick: () => setHideMyPositions(false) }
                : agreedEverything
                  ? { label: 'Show agreed claims', onClick: () => setHideAgreed(false) }
                  : hasFilters
                    ? {
                        label: 'Clear filters',
                        onClick: () => {
                          setSearch('');
                          // The menu's own clear row, so this counts as choosing the unfiltered list and
                          // the default cannot put its spaces back.
                          onSpacesClear();
                          setTopicIds([]);
                        },
                      }
                    : tab === 'matches'
                      ? // Their positions is where a match is made, and where the debated ones are kept.
                        // With none of those there is nothing of theirs to oppose, and the catalogue is
                        // the way on.
                        opponentHasPositions
                        ? { label: `See ${remoteFirstName}’s positions`, onClick: () => setTab('opponent') }
                        : seeTodaysOrExplore
                      : tab === 'opponent'
                        ? matchClaims.length > 0
                          ? { label: 'See matches', onClick: () => setTab('matches') }
                          : seeTodaysOrExplore
                        : source === 'mine'
                          ? // The same dead end one tab over: a viewer who has answered nothing
                            // cannot fill this list from here, and the whole corpus is next door.
                            AGENDA_ONLY_PICKER
                            ? seeTodaysOrExplore
                            : { label: 'Show all claims', onClick: () => setTab('explore') }
                          : undefined
          }
        >
          {showsSections ? (
            // Each data block on the curator's page is its own section, in page order.
            <div className="flex flex-col gap-4">
              {visibleSections.map((section, sectionIndex) => (
                <CollapsibleClaimSection
                  key={section.id}
                  name={section.name}
                  count={section.claims.length}
                  // Not the section's name, which a curator wrote.
                  analytics={debateActionAnalyticsAttributes('rematch', 'Recommended section toggle')}
                  onOpenChange={open => reportSectionOpen(recommendedSectionKey(section.id), open)}
                >
                  <HubCardList>
                    {section.claims.map((claim, index) =>
                      renderClaimCard(claim, sectionOffsets[sectionIndex] + index + 1)
                    )}
                  </HubCardList>
                </CollapsibleClaimSection>
              ))}
            </div>
          ) : showsTodaysSections ? (
            <div className="flex flex-col gap-4" data-testid="todays-claims-sections">
              {visibleTodaysSections.map((section, sectionIndex) => (
                <CollapsibleClaimSection
                  key={section.key}
                  name={section.name}
                  count={section.claims.length}
                  open={todaysSectionsOpen.isOpen(section.key, section.defaultOpen)}
                  onToggle={open => {
                    todaysSectionsOpen.setOpen(section.key, open);
                    recordFilter(listId, { kind: 'section', value: section.sectionId, selected: open });
                  }}
                  // Not the section's name, which an agenda's editor wrote.
                  analytics={debateActionAnalyticsAttributes('rematch', 'Today’s claims section toggle')}
                >
                  <HubCardList>
                    {section.claims.map((claim, index) =>
                      renderClaimCard(claim, todaysSectionOffsets[sectionIndex] + index + 1)
                    )}
                  </HubCardList>
                </CollapsibleClaimSection>
              ))}
            </div>
          ) : tab === 'debate' ? (
            // One list, headings between the cards rather than a list per round: a claim a later
            // extraction moves to another round is then a move within one keyed list, and its card
            // keeps its state — a failed response's error, a response still in flight — where a
            // list per round would unmount it and mount a fresh one.
            <div data-testid="from-this-debate-rounds">
              <HubCardList>
                {visibleDebateRounds.flatMap((round, roundIndex) => [
                  ...(round.label
                    ? [
                        <motion.div key={`round:${round.key}`} {...hubCardMotion} className="pt-2 first:pt-0">
                          <Text as="h2" variant="smallTitle" color="text">
                            {round.label}
                          </Text>
                        </motion.div>,
                      ]
                    : []),
                  ...round.items.map((item, index) => renderClaimCard(item.row, roundOffsets[roundIndex] + index + 1)),
                ])}
              </HubCardList>
            </div>
          ) : tab === 'matches' ? (
            <>
              <div ref={arrivalHold.topRef} />
              <div ref={arrivalHold.listRef}>
                <HubCardList>{visibleClaims.map((claim, index) => renderClaimCard(claim, index + 1))}</HubCardList>
              </div>
            </>
          ) : (
            <HubCardList>{visibleClaims.map((claim, index) => renderClaimCard(claim, index + 1))}</HubCardList>
          )}
        </HubQueryState>

        {/* GEO-3312. Claims still on their way to the graph are left out of the list rather than drawn
            without controls, so say they are coming once the list has something in it. With
            nothing in it the empty state says the same. */}
        {tab === 'debate' && !tabIsLoading && visibleCount > 0 && debatePublishingCount > 0 ? (
          <Text
            as="p"
            variant="footnote"
            color="grey-04"
            className="mt-4 text-center"
            data-testid="from-this-debate-publishing"
          >
            {debatePublishingMessage(debatePublishingCount, true)}
          </Text>
        ) : null}

        {/* GEO-3148. The end of the matches, and the way to everything of theirs. Matches arrive whole,
            so the end of the list really is the end. */}
        {activeTab === 'matches' && !tabIsLoading && visibleCount > 0 ? (
          <div className="mt-4 flex flex-col items-center gap-2 text-center" data-testid="rematch-matches-end">
            <Text as="p" variant="footnote" color="grey-04">
              That’s every match.
            </Text>
            <HubPillButton
              analyticsSurface="rematch"
              analyticsLabel="Debate rematch See all their positions"
              onClick={() => setTab('opponent')}
            >
              {`See ${remoteFirstName}’s other positions`}
            </HubPillButton>
          </div>
        ) : null}

        {/* Explore pages again (GEO-2798), so the sentinel is back — for the tagged sources only.
            Recommended is a curator's page, and the opponent's positions and the viewer's own are
            whole lists fetched by id; all three arrive complete.

            Gated on `graphFiltered` rather than on the tab: the tagged query keeps its cached pages
            while it is disabled, so `taggedHasNextPage` still answers true under a source that is
            not paging anything, and the sentinel would sit in view asking a list nobody is looking
            at for its next page. */}
        {loadingMore ? (
          // Its own breathing room rather than the column's. The cards above sit `gap-2` apart
          // inside their list, and this lands a rung further out on the column's `gap-3` — close
          // enough to read as one more card, clipped, rather than as the list saying it is still
          // working. Pushed clear, it reads as what it is.
          <div data-testid="rematch-claims-loading-more" className="pt-2">
            <HubSkeleton rows={2} />
          </div>
        ) : null}

        {mayFetchAhead && graphFiltered ? (
          <div ref={sentinelRef} data-testid="rematch-claims-scroll-sentinel" className="h-px" />
        ) : null}

        {/* GEO-3120. Claims this pair have already debated, kept out of the list above and folded
            away here. Hidden by default because a pair on their sixth debate is looking for
            something new; still reachable because going again on one is a choice geo-chat allows. */}
        {!tabIsLoading && visibleDebatedClaims.length > 0 ? (
          <div className="mt-6" data-testid="rematch-already-debated">
            <CollapsibleClaimSection
              key={`${sessionId}:${tab}`}
              name={`Already debated with ${remoteName}`}
              count={visibleDebatedClaims.length}
              defaultOpen={false}
              showCount
              analytics={debateActionAnalyticsAttributes('rematch', 'Already debated toggle')}
              onOpenChange={open => reportSectionOpen(ALREADY_DEBATED_SECTION, open)}
            >
              <HubCardList>
                {visibleDebatedClaims.map((claim, index) => renderClaimCard(claim, foldOffset + index + 1, true))}
              </HubCardList>
            </CollapsibleClaimSection>
          </div>
        ) : null}
      </main>

      {incomingRequest && session && currentUserId && (
        <DebateRequestDialog
          claim={incomingRequest.claim.claim}
          media={{ kind: 'already-live' }}
          participants={incomingRequestParticipants}
          currentUserId={currentUserId}
          formatId={incomingRequest.turn_format_id}
          turnDurationsMs={incomingRequest.turn_durations_ms}
          openRounds={requestOpenRounds(incomingRequest)}
          busy={acceptRequest.isPending || rejectRequest.isPending}
          error={
            acceptRequest.error instanceof Error
              ? acceptRequest.error.message
              : rejectRequest.error instanceof Error
                ? rejectRequest.error.message
                : null
          }
          onAccept={() => acceptRequest.mutate(incomingRequest.id)}
          onReject={() => rejectRequest.mutate(incomingRequest.id)}
          analytics={{
            accept: debateActionAnalyticsAttributes('rematch', 'Request dialog accept'),
            reject: debateActionAnalyticsAttributes('rematch', 'Request dialog reject'),
          }}
        />
      )}
      {/* Here rather than beside Leave: the header swaps its subtree as voice connects, which would
          remount an open dialog under the viewer. Mounted only while confirming applies, so a
          presence change closes it rather than leaving its text out of date. */}
      {inDebateRoom && roomPresence && roomLeaveNeedsConfirm(roomPresence.state) && (
        <RoomLeaveDialog
          open={confirmingLeave}
          onOpenChange={setConfirmingLeave}
          state={roomPresence.state}
          opponentName={firstName(remoteParticipant?.display_name) ?? UNNAMED_OPPONENT}
          onLeave={() => {
            setConfirmingLeave(false);
            leaveRoom();
          }}
          onCloseAutoFocus={event => {
            event.preventDefault();
            leaveButtonRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** What the per-space debate-claims endpoint knows about a claim's readiness. */
type ClaimReadinessState = { viewer_debate_ready: boolean; readiness_disabled_reason: string | null };

/**
 * Readiness for every claim on screen, keyed by claim entity id, so the shared card reads real
 * state. The Debate toggle it used to drive is gone (GEO-2740) — readiness now follows from
 * holding a position — but the card still reports readiness, so this stays.
 *
 * Read off the rows themselves when they carry it — geo-chat's matchmaking and rematch responses
 * both do, so nothing extra goes over the wire. A row with the field absent comes from a backend
 * that predates it (or from the graph alone); then the per-space debate-claims endpoint is asked
 * about those claims, one query per space.
 */
function useClaimReadinessByClaimId({
  claims,
  unresolved: sourceUnresolved,
}: {
  claims: DebateRematchClaim[];
  /** True while the lookup these rows' readiness comes from is still running or has failed. */
  unresolved: boolean;
}) {
  // Only the rows that don't carry readiness go to the per-space endpoint. While a source is still
  // loading its rows haven't arrived, so there is nothing to ask about yet — which is what stops a
  // guess from spending the very requests this exists to save.
  const claimIdsBySpace = React.useMemo(() => {
    const bySpace = new Map<string, string[]>();
    for (const claim of claims) {
      if (claim.viewer_debate_ready !== undefined) continue;
      const existing = bySpace.get(claim.claim.space_id);
      if (existing) existing.push(claim.claim.claim_entity_id);
      else bySpace.set(claim.claim.space_id, [claim.claim.claim_entity_id]);
    }
    return [...bySpace.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([spaceId, claimIds]) => ({ spaceId, claimIds }));
  }, [claims]);
  const perSpace = useDebateClaimsBySpaces(claimIdsBySpace);

  const byClaimId = React.useMemo(() => {
    const map = new Map<string, ClaimReadinessState>();
    // Two sources in one map — geo-chat's per-space response and the rows themselves — so both are
    // keyed canonically, and {@link readinessFor} reads it the same way. Raw, the second loop's
    // entries could never overwrite the first's for the same claim.
    for (const claim of perSpace.claims) {
      map.set(normId(claim.claim_entity_id), {
        viewer_debate_ready: claim.viewer_debate_ready,
        readiness_disabled_reason: claim.readiness_disabled_reason,
      });
    }
    for (const claim of claims) {
      if (claim.viewer_debate_ready === undefined) continue;
      map.set(normId(claim.claim.claim_entity_id), {
        viewer_debate_ready: claim.viewer_debate_ready,
        readiness_disabled_reason: claim.readiness_disabled_reason ?? null,
      });
    }
    return map;
  }, [claims, perSpace.claims]);

  // A claim missing from a settled lookup genuinely has no readiness row, so `false` is the truth.
  // Missing while a lookup is still running or has failed means we don't know, and a switch drawn
  // from a guess is worse than one that waits.
  const unresolved = sourceUnresolved || perSpace.isLoading || perSpace.isError;
  return { byClaimId, unresolved };
}

/**
 * A rematch claim in the hub's card, so the picker and the debates side panel read as one surface.
 * The rematch API models sides per session participant, so the shared `DebateClaimPositionSummary`
 * shape is assembled here.
 */
function RematchClaimCard({
  claim,
  session,
  currentUserId,
  opponent,
  opponentPositionKnown,
  chatPosition,
  readiness: claimReadiness,
  onRequest,
  onRestore,
  restoring = false,
  busy,
  requestError,
  previouslyDebated = false,
  context = null,
  headerMeta = null,
}: {
  claim: DebateRematchClaim;
  session: DebateRematchSession | null;
  currentUserId: string | null;
  opponent: DebateRematchParticipant | null;
  /** A failed or pending participant lookup cannot establish that the opponent has no position. */
  opponentPositionKnown: boolean;
  /** geo-chat's own copy of this viewer's position; `undefined` when it has no row yet. */
  chatPosition: boolean | null | undefined;
  readiness: ClaimReadinessState | null;
  /** True while any readiness lookup is still running or has failed. */
  onRequest: () => void;
  /** Makes a "Recently rejected" claim available again (GEO-4007). */
  onRestore?: (rejectedClaimId: string) => void;
  restoring?: boolean;
  busy: boolean;
  /** The last request error for this claim. */
  requestError?: string | null;
  /** The pair have debated this claim against each other before (GEO-3120). */
  previouslyDebated?: boolean;
  /** Drawn under the card, above any refusal. */
  context?: React.ReactNode;
  /** Drawn in the card's meta row beside the space — "From this debate" says who said the claim. */
  headerMeta?: React.ReactNode;
}) {
  // `true` off a room, so this route's gate is unchanged. See `useRoomOpponentPresent`.
  const roomOpponentPresent = useRoomOpponentPresent();
  const remotePosition = claim.participants.find(side => side.user_id === opponent?.user_id)?.position ?? null;
  const showOpponentPosition = opponent !== null && opponentPositionKnown && remotePosition !== null;

  // A claim whose stored kind didn't parse still has to render; 'stance' is the fallback
  // `responsePositionLabel` already applies, so the labels agree either way.
  const responseKind = resolveClaimResponseKind();

  // The client knows its own answer long before geo-chat echoes it back. Reading the optimistic
  // copy is what keeps the side you just picked highlighted, and Request debate appearing with it,
  // instead of both waiting on a refetch.
  const { optimisticResponse } = useEntityResponse({
    entityId: claim.claim.claim_entity_id,
    spaceId: claim.claim.space_id,
    responseKind,
  });
  const responseIndexing = useEntityResponseIndexingSnapshot({
    entityId: claim.claim.claim_entity_id,
    spaceId: claim.claim.space_id,
    responseKind,
  });
  /**
   * The side the viewer holds, as well as it can be known: their in-flight answer where there is
   * one, and otherwise **geo-chat's** record.
   *
   * Deliberately not the graph, which this used to fall back to. That fallback caused two things.
   * It made the old readiness check compare a value against itself (the request was pressable and
   * geo-chat rejected it), and it made the control flicker: the optimistic answer clears when the
   * mutation settles, the graph is still ten seconds behind, so `opposing` collapsed and took the
   * whole footer with it — ready, then gone, then ready again.
   *
   * Falling back to `chatPosition` is not the same trap. There the fallback was a different source
   * from the one that validates the request; here they are the same source, so agreement is real.
   */
  /**
   * One snapshot, read at the card's threshold rather than the response hook's.
   *
   * `optimisticResponse` is derived from this same snapshot, so the two can never disagree about
   * *what* the answer is — but they disagree about when it is over. It goes undefined outside
   * `reconciling`/`delayed`, while the card counts anything but `idle` as still in flight. So at
   * `indexed` the pill stays lit and this fell straight through to geo-chat, which had not echoed
   * the write yet: `opposing` collapsed and unmounted the whole footer under a pill that was still
   * on. The button did not change label; it left.
   *
   * Matching the card's threshold is what keeps a card and its own footer describing one moment.
   */
  const inFlightResponse =
    optimisticResponse !== undefined ? optimisticResponse : responseIndexing.pending?.expectedResponse;

  const localPosition =
    inFlightResponse === undefined
      ? (chatPosition ?? null)
      : inFlightResponse === null
        ? null
        : inFlightResponse === 'positive';

  const openClaim = useOpenClaimInSidePanel();

  const positions = React.useMemo(() => rematchPositionSummaries(claim, session), [claim, session]);

  // geo-chat's copy, deliberately — not the optimistic one. The card reads the viewer's own
  // in-flight response off the indexing snapshot for display, and uses this field for the two
  // questions only the server can answer: whether it is safe to send readiness yet, and whether the
  // position summaries already count the viewer. Handing it the optimistic answer claimed the
  // server agreed the instant the viewer clicked, which sent readiness before there was an indexed
  // response to hang it on and suppressed the optimistic avatar the card would otherwise add.
  //
  // `chatPosition`, not `claim.participants`. This used to read the latter, on the same reasoning —
  // except the assembly upstream overwrites those sides with the graph's, so "the server's copy"
  // had quietly become the indexer's. The card falls back to this field the moment the indexing
  // snapshot clears, so a graph that had not caught up yet took the viewer's own side off the card
  // and left it off for as long as `web.write.entity_response` took (p50 9.9s, p95 48.6s). It came
  // back only when the indexer landed, or when the viewer answered a second time (GEO-2808).
  const readiness: MatchmakingReadiness = {
    response_kind: responseKind,
    viewer_response:
      chatPosition === null || chatPosition === undefined
        ? null
        : { position: chatPosition, position_label: responsePositionLabel(chatPosition) },
    viewer_debate_ready: claimReadiness?.viewer_debate_ready ?? false,
    readiness_disabled_reason: claimReadiness?.readiness_disabled_reason ?? null,
  };

  return (
    <MatchmakingClaimCard
      claim={claim.claim}
      positions={positions}
      readiness={readiness}
      headerMeta={headerMeta}
      analyticsSurface="rematch"
      showParticipants={false}
      noteFor={position =>
        showOpponentPosition && (
          <ClaimResponseTag
            response={{ stance: remotePosition ? 'agree' : 'disagree' }}
            personName={opponent.display_name}
            forPosition={position}
          />
        )
      }
      // The card's own offer is replaced rather than hidden. A rematch request is its own mutation
      // with its own gating, but it is the same offer to the reader — so it wears the same control
      // in the same place instead of a footer button of its own (GEO-2825). Nothing to watch here
      // either: the picker has no active-debate signal, and it is mid-session anyway, so
      // `activeDebate` has no reader.
      // The picker already has the session rows. Use their shared rematch control instead of
      // falling through to the per-claim lookup used by the entity panel.
      hideEndSlot
      // Only when there is something to offer, the same way the side panel renders its control only
      // once a match exists. Rendering it unconditionally put a dead disabled button on every card.
      endSlot={
        <RematchRequestControl
          session={session}
          claimId={claim.claim.claim_entity_id}
          spaceId={claim.claim.space_id}
          chatPosition={chatPosition}
          localPosition={localPosition}
          remotePosition={remotePosition}
          opponentPresent={roomOpponentPresent}
          indexingDelayed={responseIndexing.status === 'delayed'}
          busy={busy}
          // Session first, for rows that came straight from a batch fetched before a restore.
          recentlyRejected={isRematchClaimRejected(session, claim.claim.claim_entity_id, claim.recently_rejected)}
          previouslyDebated={previouslyDebated}
          onRequest={onRequest}
          onRestore={onRestore}
          restoring={restoring}
          analytics={debateActionAnalyticsAttributes('rematch', 'Request debate')}
        />
      }
      // The refusal stays in a full-width row rather than riding the control into the header. The
      // end slot cannot shrink — it holds a fixed-height pill beside the space chip — so a sentence
      // like "respond to this claim before requesting a rematch" would set its max-content width and
      // push the row wider than the card. geo-chat's refusals here are sentences, not the couple of
      // words the side panel's are, which is why that surface can keep its own inline.
      footer={
        context || requestError ? (
          <>
            {context}
            {requestError ? (
              <div role="alert" className="mt-2">
                <Text as="p" variant="footnote" color="red-01">
                  {requestError}
                </Text>
              </div>
            ) : null}
          </>
        ) : null
      }
      // `positions` locates the viewer by geo-chat user id, which is null until the token exchange
      // lands. Until then `chatPosition` reads as "no position" for someone the summaries
      // may already count, and the card would draw them onto a second side.
      viewerIdentityPending={currentUserId === null}
      // geo-chat has no row for this claim, which `readiness.viewer_response` below flattens to the
      // same `null` it uses for "no position". The card needs the difference: its sides here are the
      // graph's, and correcting them against an answer nobody gave takes the viewer off the side
      // the graph says they hold (GEO-2807).
      viewerResponseUnknown={chatPosition === undefined}
      // No second source for the viewer's side here. `viewerResponseUnknown` above covers geo-chat
      // having no row at all; this also covers a row reporting "no position", where filling the gap
      // from the indexed response would highlight a side the viewer has withdrawn while the footer
      // below — which reads `chatPosition` raw — went on refusing the request.
      reconcileWithIndexedResponse={false}
      // Reading a claim shouldn't cost the session: navigating to its entity page would leave the
      // rematch behind, so open it beside the picker instead.
      onOpenClaim={() => openClaim(claim.claim)}
    />
  );
}

/** A "From this debate" claim the graph has, and its picker row (GEO-2870, GEO-3312). */
type FromThisDebateItem = { claim: FromThisDebateClaim; row: DebateRematchClaim };

/**
 * What "From this debate" says about claims still on their way to the graph (GEO-3312) — as the
 * empty state, or under a list that already has some (`more`).
 */
function debatePublishingMessage(count: number, more: boolean): string {
  const claims = `${count} ${more ? 'more ' : ''}${pluralize('claim', count)} from this debate`;
  return `${claims} ${count === 1 ? 'is' : 'are'} publishing to Geo. ${count === 1 ? 'It appears' : 'They appear'} here in a minute or two.`;
}

/** How often the "From this debate" tab re-asks the graph for claims it does not have yet. */
const DEBATE_CLAIM_PUBLISH_POLL_MS = 15_000;

/** Which turn of the debate a claim came from, by its speaker. */
const NO_TOPIC_SUGGESTIONS: { id: string; name: string | null; count: number }[] = [];

/** Whether a claim's own text contains what was searched for. */
function claimTextMatches(claim: DebateRematchClaim, search: string): boolean {
  return claim.claim.claim.toLowerCase().includes(search.toLowerCase());
}

/** A line of context under a claim card's body. */
function CardCaption({ children }: { children: React.ReactNode }) {
  return (
    <Text as="p" variant="footnote" color="grey-04" className="mt-2">
      {children}
    </Text>
  );
}

/** Which topics a search matched a claim through, when its own text did not match (GEO-3223). */
function TopicMatchCaption({ names }: { names: string[] }) {
  return (
    <CardCaption>
      Tagged <span className="text-text">{names.join(', ')}</span>
    </CardCaption>
  );
}

/** The page's names for its collapsible sections, so it can tell which of them are closed. */
const ALREADY_DEBATED_SECTION = 'already-debated';
const recommendedSectionKey = (sectionId: string) => `recommended:${sectionId}`;

/** GEO-3489. A Today's claims heading, and whether it starts open. */
type TodaysSection = {
  key: string;
  name: string;
  defaultOpen: boolean;
  /** What a toggle of it is recorded as (GEO-3495): the agenda's data block, or Earlier this week. */
  sectionId: string;
};
/** A Today's claims card, with what its impressions and requests are attributed to (GEO-3495). */
type TodaysItem = { row: DebateRematchClaim; sectionKey: string; scope: TodaysCardScope };

const NO_TODAYS: { sections: TodaysSection[]; items: TodaysItem[] } = { sections: [], items: [] };
const todaysSectionKeyOf = (section: TodaysSection) => section.key;
const todaysItemKeyOf = (item: TodaysItem) => claimRowKey(item.row);

/**
 * One row per claim, keeping the first that survived the gates.
 *
 * The tagged rows arrive one per tag, so a claim tagged in several spaces gets a chance in each —
 * which is the point, since only some of them may be publishable or shown to this viewer. Once the
 * gates have run, the list wants the claim once.
 */

/**
 * A tab's rows, split into the new ones and the ones the pair have already debated (GEO-3120).
 *
 * Split after each list's hold rather than inside its builder, so every hold, order and settling
 * rule above keeps seeing the whole list it always did, and the rows only part ways on the way out.
 */
function splitByDebated(rows: DebateRematchClaim[], isDebated: (claim: DebateRematchClaim) => boolean) {
  const fresh: DebateRematchClaim[] = [];
  const debated: DebateRematchClaim[] = [];
  for (const row of rows) (isDebated(row) ? debated : fresh).push(row);
  return { fresh, debated };
}

/** Both sides of a rematch claim, in the shape the shared card draws avatars from. */
function rematchPositionSummaries(
  claim: DebateRematchClaim,
  session: DebateRematchSession | null
): DebateClaimPositionSummary[] {
  return [true, false].map(position => {
    const holders = claim.participants.filter(side => side.position === position);
    const participants = holders
      .map(holder => session?.participants.find(participant => participant.user_id === holder.user_id))
      .filter((participant): participant is DebateRematchParticipant => participant !== undefined);

    return {
      position,
      // Our word, not the holder's — see `positionSummariesFromCounts`. This used to prefer a
      // server-supplied label so that an authoritative Verify/Dispute survived, which is exactly
      // what must not happen now.
      position_label: responsePositionLabel(position),
      total_count: holders.length,
      // Only meaningful for the hub's "available now" counts; a rematch is already a fixed pair,
      // so there is nobody here the viewer would send a request to.
      available_now_count: 0,
      // The people this surface knows are on the side, which is what the stack draws. It has to be
      // its own number rather than reusing `available_now_count`: that is 0 here, and while the
      // stack was gated on it these faces were silently never rendered.
      present_count: participants.length,
      participants,
    };
  });
}

/**
 * The space a claim actually lives in.
 *
 * Everything the picker does with a claim is scoped to one space — the response is published
 * against it, geo-chat keys its claim row and readiness on it, and the "Is factual" value that
 * decides the response kind is read from it. Getting it wrong means responding in one space and
 * asking to debate in another, which the server answers with "respond to this claim in this space
 * before enabling debate readiness".
 *
 * `entity.spaces` can't answer it: it is ordered by a fixed space ranking and counts every space
 * holding *any* value or even an inbound relation, so `spaces[0]` is a space that merely mentions
 * the claim whenever that space outranks the claim's own — a Podcasts claim cited from Root or
 * Crypto resolves to those. Prefer the spaces where the claim is actually named, which is how the
 * entity side panel scopes the same entity.
 *
 * `canPublishIn`, where given, is consulted before the ranking. A claim named in both a personal
 * space and a public one is a real case — a debater publishes into their own space and a curator
 * later adds the claim to a shared one — and the space ranking has no opinion on which to pick:
 * neither is in its table, so the tie falls to array order. Picking the personal space there loses a
 * claim that is perfectly debatable in the public one, since the home space is exactly what decides
 * where the debate is published. So: rank among the spaces that could receive it, and fall back to
 * the plain ranking when none can, which leaves the claim to be filtered out on its merits rather
 * than resolving to no space at all.
 */
function claimHomeSpaceId(
  entity: {
    spaces: string[];
    values?: Array<{ isDeleted?: boolean; property: { id: string }; spaceId: string; value: string }>;
  },
  canPublishIn?: (spaceId: string) => boolean
): string | null {
  const named = [...claimNamedSpaceIds(entity)];
  const publishable = canPublishIn ? (ids: string[]) => ids.filter(canPublishIn) : (ids: string[]) => ids;

  return (
    getTopRankedSpaceId(publishable(named)) ??
    getTopRankedSpaceId(named) ??
    getTopRankedSpaceId(publishable(entity.spaces)) ??
    getTopRankedSpaceId(entity.spaces) ??
    null
  );
}

/** The spaces a claim is actually named in — where it lives, as opposed to where it is mentioned. */
function claimNamedSpaceIds(entity: {
  values?: Array<{ isDeleted?: boolean; property: { id: string }; spaceId: string; value: string }>;
}): Set<string> {
  const namedSpaceIds = new Set<string>();
  for (const value of entity.values ?? []) {
    if (
      value.isDeleted !== true &&
      uuidToHex(value.property.id) === uuidToHex(SystemIds.NAME_PROPERTY) &&
      typeof value.value === 'string' &&
      value.value.trim().length > 0
    ) {
      namedSpaceIds.add(value.spaceId);
    }
  }
  return namedSpaceIds;
}

/**
 * Every space a claim could resolve its home to. The publishability lookup covers all of them, so
 * {@link claimHomeSpaceId} has the types it needs to choose between them rather than choosing first
 * and discovering afterwards that the space it picked can never receive the debate.
 */
function claimCandidateSpaceIds(entity: {
  spaces: string[];
  values?: Array<{ isDeleted?: boolean; property: { id: string }; spaceId: string; value: string }>;
}): string[] {
  return [...new Set([...claimNamedSpaceIds(entity), ...entity.spaces])];
}

function rematchCancellationMessage(reason: string) {
  switch (reason) {
    case 'claim_response_withdrawn':
      return 'This request was cancelled because a participant withdrew their response.';
    case 'claim_response_kind_changed':
      return 'This request was cancelled because the claim’s response type changed.';
    case 'claim_response_position_changed':
    case 'claim_responses_not_opposed':
    case 'claim_response_changed_during_accept':
      return 'This request was cancelled because the responses no longer oppose each other.';
    default:
      return 'This debate request is no longer available.';
  }
}

/**
 * The debates hub panel's tab, reused here (GEO-2992).
 *
 * Two surfaces that do the same job had two different tab treatments — a 1.4rem strip here, the
 * hub's `text-quoteMedium` row with an underlined active tab there. `tabGroupTabLinkStyles` is the
 * hub's, so this row now reads as the same control in a second place rather than as its own thing.
 */
/** One tab of the picker's strip (GEO-3148): its label, and its count where it has one. */
type PickerTabSpec = {
  id: PickerTab;
  label: string;
  count?: { value: number; pending: boolean; pendingLabel: string };
};

function TabButton({
  label,
  count,
  active,
  onClick,
}: Pick<PickerTabSpec, 'label' | 'count'> & { active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      // Without a label a tab click reached the warehouse as a bare class list, so nobody could tell
      // which tab people picked (GEO-3148). The hub's tabs are labelled the same way.
      {...debateActionAnalyticsAttributes('rematch', `${label} tab`, 'navigate_debate_rematch')}
      // Read by `ScrollableTabRow` to bring the selected tab into view.
      data-tab-active={active ? 'true' : undefined}
      // `aria-pressed`, not `aria-selected`: these are plain buttons with no `role="tab"` and no
      // `tablist` around them, and `aria-selected` is not supported on a button — it was being
      // dropped, so nothing announced which tab was active.
      aria-pressed={active}
      // `shrink-0` so a narrow screen scrolls the strip rather than squeezing three tabs into the
      // width of one. The rest — `text-quoteMedium`, the active/inactive colours, `whitespace-nowrap`
      // — comes from the shared styles.
      className={cx(tabGroupTabLinkStyles({ active }), 'shrink-0')}
    >
      {label}
      {count ? (
        <TabCount count={count.value} pending={count.pending} active={active} pendingLabel={count.pendingLabel} />
      ) : null}
      {/* Drawn over the row's baseline rather than instead of it, so the marker and the hairline
          line up exactly. `bottom-[-8px]` is the strip's own `pb-2`, and `z-100` keeps it above the
          rule — the same marker the debates hub panel draws. */}
      {active ? <span aria-hidden className="absolute right-0 bottom-[-8px] left-0 z-100 h-px bg-text" /> : null}
    </button>
  );
}

/**
 * A tab's count. The badge keeps its size whether it holds a number or a skeleton, so the strip does
 * not reflow when the number lands — and a skeleton says "still counting", where `0` would say "none"
 * and usually be wrong (GEO-2656).
 *
 * `h-5`, not `min-h-6`: anything taller than the 22px label line makes the tab taller than its
 * neighbours, and the active marker is positioned from each tab's own bottom — so it would sit a
 * pixel below the rule every other tab's marker meets.
 */
function TabCount({
  count,
  pending,
  active,
  pendingLabel,
}: {
  count: number;
  pending: boolean;
  active: boolean;
  pendingLabel: string;
}) {
  return (
    <span
      className={cx(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-metadataMedium tabular-nums',
        active ? 'bg-text text-white' : 'bg-grey-01 text-grey-04'
      )}
    >
      {pending ? <Skeleton radius="rounded-full" className="h-3 w-3" aria-label={pendingLabel} /> : count}
    </span>
  );
}
