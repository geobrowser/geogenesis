'use client';

import * as React from 'react';

import cx from 'classnames';
import { useAtomValue, useSetAtom, useStore } from 'jotai';

import { capture } from '~/core/analytics';
import { type Debate, GeoChatRequestError } from '~/core/debates/api';
import { compositeTopSlot } from '~/core/debates/composite-top-slot';
import type { DebatePageFeedState, DebatePagePlayerState } from '~/core/debates/debate-page-outcome';
import { clickAsksToPlay, useFeedPlaybackYield } from '~/core/debates/debate-playback-gate';
import { isRemovedDebateAnswer } from '~/core/debates/debate-removal';
import { useDebate, useProcessedVideoDebateIds, useSpaceDebates } from '~/core/debates/hooks';
import { MomentsCardPlayer } from '~/core/debates/moments-player/moments-card-player';
import { isWatchableDebate } from '~/core/debates/playback-utils';
import { type DebatePageOutcome, useDebatePageOutcome } from '~/core/debates/use-debate-page-outcome';
import { DEEP_LINK_MODALS } from '~/core/deep-links/modal-deep-link';
import { useDeepLinkEffect, useDeepLinkParams } from '~/core/deep-links/use-deep-link';
import { useComments } from '~/core/hooks/use-comments';
import { useOpenClaimInSidePanel } from '~/core/hooks/use-open-claim-in-side-panel';
import { useSpace } from '~/core/hooks/use-space';
import { ID } from '~/core/id';
import { observePanelNavigation } from '~/core/utils/entity-side-panel-link';
import { isModifiedClick } from '~/core/utils/is-modified-click';
import { NavUtils } from '~/core/utils/utils';

import { Avatar } from '~/design-system/avatar';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';
import { Text } from '~/design-system/text';

import { EntityCommentsPanel } from '~/partials/comments/entity-comments-panel';
import { holdCommentsInView } from '~/partials/comments/hold-comments-in-view';
import { EXPLORE_CARD_TITLE_CLASS_NAME } from '~/partials/explore/explore-card-title';

import { useIsMediaAdmin } from '../moments-editor/hooks';
import {
  DEBATE_CARD_WIDE_WRAPS_BELOW,
  DEBATE_CARD_WRAPS_BELOW,
  debateCardColumnWidth,
} from './debate-card-column-width';
import { DebateClaimFooter } from './debate-claim-footer';
import { DebateClaimsPanel } from './debate-claims-panel';
import { DebateFeedMobileBar } from './debate-feed-mobile-bar';
import { DebateFeedPlayer } from './debate-feed-player';
import { type DebateFeedSurface, debateFeedHref } from './debate-feed-url';
import { DebateInteractionBar } from './debate-interaction-bar';
import { type DebateMediaMode, DebateMediaModeToggle, useDebateMediaMode } from './debate-media-mode';
import { DebateOverflowMenu, useCanRemoveDebate } from './debate-overflow-menu';
import { DebateScrollHint, scrollHintBounceProps, useDebateScrollHint } from './debate-scroll-hint';
import { DEBATE_FEED_HOLDS_FULL_PLAYBACK } from './feed-full-playback';
import { type FullscreenQueueEntry, ownHistoryState } from './fullscreen-queue';
import { viewerDocumentTitle, viewerTitleId } from './immersive-viewer-model';
import { ImmersiveViewerItem, ImmersiveViewerShell } from './lazy-immersive-viewer';
import { DebateShareDialog } from './lazy-share-dialog';
import { useLineClampOverflow } from './line-clamp-overflow';
import { useStillFrameShown } from './still-frame-timing';
import { useDebateShareAction } from './use-debate-share-action';
import { useDebatesBestOrder } from './use-debates-best-order';
import type { FullscreenQueue } from './use-fullscreen-queue';
import { useQueuedDebates } from './use-queued-debates';
import { debateFeedPanelAtom, debateFullscreenActiveAtom, openDebateFeedPanelAtom } from '~/atoms';

const PAGE_SIZE = 5;
const NO_QUEUE_ENTRIES: FullscreenQueueEntry[] = [];
/** Below this much of the debate on screen, the Debate page counts it as scrolled away (GEO-3869). */
const SCROLLED_AWAY_RATIO = 0.25;
/** How many cards past the active one open their recordings. See the `preload` prop below. */
const PRELOAD_AHEAD = 2;
/**
 * The longest the debate page holds the next cards' preloading for the linked debate to start. A
 * backstop: the linked card reports a start, a refused autoplay or an error well before this.
 */
const LINKED_START_HOLD_MS = 8_000;
/**
 * How wide the debate card's column may get, which with its fixed-ratio media is really a height
 * budget: grow or shrink the media with the viewport while reserving the navbar, the 20px above the
 * card, and the card's chrome under the media — frame, the meta line under the video, a two-line
 * claim at the debates app's size and the app's 44px vote row (GEO-3833). That chrome is about
 * 196px: 40 for the meta line and the 16px above it, 94 for the claim and its 20px above and below,
 * 44 for the vote row, 16 under it and the frame — 27px more than the 169px the earlier, compact
 * footer measured in Chrome (GEO-3454), which is the 1.4rem added to the budget below. The results
 * row a vote reveals is not reserved, as in the app. The app's row never wraps (its labels give way to the thumbs instead), so the wrapped
 * budget in `debateCardColumnWidth` only ever narrows a card that was already narrow.
 *
 * Phones get a budget of their own (`--debate-feed-phone-column-width`), since their chrome differs:
 * the feed's own 44px bar, 12px above and below the card, and the same 196px under the media, so
 * `width ≤ (dvh − 44 − 24 − 196 − 2) / 1.2042 + 2`, i.e. `83dvh − 219px`. `dvh` is what keeps the
 * card inside the part of the screen a phone browser's toolbars leave. It does not reserve the
 * signed-out note: the item scrolls, so the note is reachable. Phone actions stay on one compact
 * row, so their budget does not subtract the desktop wrapped row. Claims open in the entity panel
 * instead of expanding the card. Never wider than the screen less 16px a side, nor narrower than
 * 240px, under which a face is too small to read.
 */
const debateColumnStyle = (wrapsBelow: number) =>
  ({
    '--debate-feed-column-width': `clamp(280px, min(calc(100cqw - 2rem), ${debateCardColumnWidth('82.9dvh - 15.05rem', wrapsBelow)}), 640px)`,
    '--debate-feed-phone-column-width': 'clamp(240px, calc(83dvh - 219px), calc(100cqw - 2rem))',
  }) as React.CSSProperties;

const DEBATE_COLUMN_STYLE = debateColumnStyle(DEBATE_CARD_WRAPS_BELOW);
/** With the "…" for people who may remove the debate, whose actions wrap sooner. */
const DEBATE_COLUMN_WIDE_ACTIONS_STYLE = debateColumnStyle(DEBATE_CARD_WIDE_WRAPS_BELOW);

export function DebatesBrowseFeed({
  spaceId,
  initialDebateId,
  initialSeekSeconds = null,
  fallback,
  removedView,
  surface = initialDebateId ? 'debate-page' : 'debates-tab',
  queue,
  belowLinkedDebate,
}: {
  spaceId: string;
  initialDebateId?: string;
  /**
   * Where to start the anchored debate, in seconds — from a link that named a moment.
   *
   * Only ever applied to {@link initialDebateId}: a position means nothing on the debates that
   * happen to be scrolled to next, and carrying it down the feed would seek every card a reader
   * passes. See `debate-timecode.ts` for the param this comes from.
   */
  initialSeekSeconds?: number | null;
  /** Rendered instead of the feed when {@link initialDebateId} can't be resolved in this space. */
  fallback?: React.ReactNode;
  /**
   * Rendered instead of {@link fallback} when geo-chat says the anchored debate was removed
   * (GEO-2785). The entity page usually learns that on the server and never mounts the feed, but a
   * debate removed after the page rendered — or while the server-side check failed open — lands
   * here, and the plain entity page is the one thing a removed debate must not fall back to.
   */
  removedView?: React.ReactNode;
  /**
   * Where the feed is mounted, so the URL can follow the debate on screen. See
   * {@link DebateFeedSurface}. Defaults to the debate page when anchored, the tab when not — the
   * tab passes it explicitly, since it anchors too when its URL names a debate.
   */
  surface?: DebateFeedSurface;
  /**
   * GEO-3973. Full screen opened from Explore: the feed is the debates Explore showed, from the one
   * opened on, instead of this space's. Each keeps its own space; `spaceId` is only the page's.
   * Previous goes back through the debates watched here, Next follows the queue and asks for more
   * at its end, and both stop at the ends. Without it, the page is the single debate and the
   * space's feed below it, as before.
   */
  queue?: FullscreenQueue;
  /**
   * The Debate page's own content below the linked debate (GEO-3869). When given with
   * {@link initialDebateId}, the feed stops being a feed: it shows only the linked debate, with
   * whatever this returns for it below, in a plain scroll instead of one debate per snap. The rest
   * of the space's debates never load, so scrolling down can't carry the viewer into another one.
   * Returns null when there is nothing to add, and the debate then stands alone.
   */
  belowLinkedDebate?: (debate: Debate) => React.ReactNode;
}) {
  // A queue is a feed of Explore's debates: never the single linked debate (GEO-3963 C6).
  const linkedOnly = belowLinkedDebate != null && initialDebateId != null && !queue;
  const [visibleCount, setVisibleCount] = React.useState(PAGE_SIZE);
  // Enough of the queue read to fill the window and preload past it.
  const queued = useQueuedDebates(queue?.entries ?? NO_QUEUE_ENTRIES, queue ? visibleCount + PRELOAD_AHEAD + 1 : 0);
  const debatesQuery = useSpaceDebates(spaceId, !queue);
  // The visit's outcome is about a debate's own page. The tab anchors too when reloaded on a
  // `?debate=` URL, but that is still a visit to the tab.
  const pageOutcome = useDebatePageOutcome(surface === 'debate-page' ? initialDebateId : undefined);
  const queuedDebates = queued.debates;
  const listedDebates = React.useMemo(
    () => (queue ? queuedDebates.map(entry => entry.debate) : (debatesQuery.data?.debates ?? [])),
    [queue, queuedDebates, debatesQuery.data?.debates]
  );
  // The queue's own spaces, by debate: comments, the space badge, share and votes each use theirs.
  const queueSpaceById = React.useMemo(
    () => new Map(queuedDebates.map(entry => [entry.debate.id, entry.spaceId])),
    [queuedDebates]
  );
  const spaceOf = (debate: Debate) => queueSpaceById.get(debate.id) ?? spaceId;
  // The queue stands in for the listing: loading until the debate opened on has been read.
  const listLoading = queue ? !queued.firstSettled : debatesQuery.isLoading;
  const listError = queue ? null : debatesQuery.error;

  // GEO-2764. The space listing is capped — `list_space_debates` is `LIMIT 50` with no pagination
  // and no way to ask for one specific debate — so a perfectly watchable debate can simply be past
  // the window and absent from it. Resolving the anchor from that listing therefore fails for
  // reasons that have nothing to do with the debate: the AI space sits at exactly 50 today, and a
  // viewer who participated in any incomplete debate there pushes their own count over and loses
  // the oldest few. The next completed debate in that space tips it for everyone at once.
  //
  // So fetch the anchor by id instead of requiring it to appear, and alongside the listing rather
  // than after it (GEO-3604): the anchor is shown from its own row as soon as it is ready, and the
  // listing is 50 rows. On the debate page the server has usually seeded it already. Stops asking
  // once the listing has it.
  const anchorListed = initialDebateId != null && listedDebates.some(debate => ID.equals(debate.id, initialDebateId));
  const anchorQuery = useDebate(initialDebateId ?? '', initialDebateId != null && !anchorListed);

  // Two-stage gate (GEO-2412). `isWatchableDebate` only proves both raw recordings exist; a debate
  // whose media job failed or never ran still passes it, so readiness decides what renders.
  //
  // The directly-fetched anchor goes through the same gate as everything else — being navigated to
  // is not a reason to play a debate that has no video.
  const candidates = React.useMemo(() => {
    const listedWatchable = listedDebates.filter(isWatchableDebate);
    // Only the linked debate is a candidate when nothing else will be shown, so the others' media
    // lookups are never made.
    const watchable = linkedOnly
      ? listedWatchable.filter(debate => ID.equals(debate.id, initialDebateId))
      : listedWatchable;
    const anchor = anchorQuery.data;
    if (!anchor || !isWatchableDebate(anchor)) return watchable;
    if (watchable.some(debate => ID.equals(debate.id, anchor.id))) return watchable;
    return [...watchable, anchor];
  }, [listedDebates, anchorQuery.data, linkedOnly, initialDebateId]);
  const candidateIds = React.useMemo(() => candidates.map(debate => debate.id), [candidates]);
  const {
    processedIds,
    isLoading: mediaLoading,
    hasError: mediaError,
  } = useProcessedVideoDebateIds(candidateIds, candidateIds.length > 0);

  // The same ranking the explore page's "Best" sort uses, so what plays after the debate you
  // opened is what that sort would have put in front of you.
  // Not for a queue, which keeps Explore's order, nor for the linked debate alone.
  const { rankByDebateId, isLoading: bestOrderLoading } = useDebatesBestOrder(
    spaceId,
    candidateIds.length > 0 && !queue && !linkedOnly
  );

  // Every debate the viewer has reached, plus the ones already preloading after it, in the order they
  // were shown. Nothing may be inserted above or among them.
  //
  // The feed is a mandatory snap container, and browsers keep it snapped to the *element* it was on
  // when content changes around it. So a debate slotted in above the one on screen does not push the
  // viewer's card down — it drags the scroll position down with it, and the viewer is carried past
  // debates they never saw. The readiness lookups resolve one at a time and each can rank anywhere,
  // so on a slow connection a feed opened at the top ended up a dozen cards down within seconds. A
  // listing refetch that adds a debate does the same at any time. Below the pinned run the order is
  // still free to settle: nothing there is on screen.
  const [pinnedIds, setPinnedIds] = React.useState<readonly string[]>([]);

  // An anchored feed shows the anchor alone until the listing, ranking and readiness settle, then the
  // rest joins below it in final order (GEO-3604). Latched, so a later refetch never removes the rest.
  const restSettled = !listLoading && !bestOrderLoading && !mediaLoading;
  const [restShown, setRestShown] = React.useState(restSettled);
  if (restSettled && !restShown) setRestShown(true);

  const rankedDebates = React.useMemo(() => {
    const processed = new Set(processedIds);
    if (initialDebateId != null && !restShown) {
      const anchor = candidates.find(debate => ID.equals(debate.id, initialDebateId) && processed.has(debate.id));
      return anchor ? [anchor] : [];
    }

    // Held back the way the media lookups hold it back — by having nothing to show yet rather than
    // by a flag, since the flag below only drives the empty and anchor states. Painting in recency
    // order first would move the next debate out from under someone already scrolling. A ranking
    // that fails rather than loads leaves this empty, so the feed falls through to recency.
    if (bestOrderLoading) return [];
    // A queue is already in order, the anchor first, and holds only what can play.
    if (queue) return candidates.filter(debate => processed.has(debate.id));

    // Recency is the tiebreak, not the rule: the ranking covers published, named debates, so
    // anything it hasn't scored still plays — after the ranked ones, newest first, exactly as the
    // whole feed used to be ordered.
    const rankOf = (debate: Debate) => rankByDebateId.get(ID.uuidToHex(debate.id)) ?? Number.MAX_SAFE_INTEGER;
    const sorted = candidates
      .filter(debate => processed.has(debate.id))
      .sort((a, b) => rankOf(a) - rankOf(b) || completedTime(b) - completedTime(a));
    if (!initialDebateId) return sorted;
    // Navigating to a Debate entity lands you on that debate: hoist it to the top so it's the
    // first full-screen video, then let the rest of the space's debates scroll in below it.
    const anchorIndex = sorted.findIndex(debate => ID.equals(debate.id, initialDebateId));
    if (anchorIndex <= 0) return sorted;
    const [anchor] = sorted.splice(anchorIndex, 1);
    return [anchor, ...sorted];
  }, [candidates, processedIds, initialDebateId, rankByDebateId, bestOrderLoading, restShown, queue]);

  const { debates, pinnedCount } = React.useMemo(() => {
    if (pinnedIds.length === 0) return { debates: rankedDebates, pinnedCount: 0 };
    const byId = new Map(rankedDebates.map(debate => [debate.id, debate]));
    // A pinned debate that has left the listing goes: there is nothing left to play. It stops
    // counting as pinned too, or the run would stall short of the viewer — see the pin effect.
    const pinned = pinnedIds.flatMap(id => byId.get(id) ?? []);
    const pinnedSet = new Set(pinned.map(debate => debate.id));
    return {
      debates: [...pinned, ...rankedDebates.filter(debate => !pinnedSet.has(debate.id))],
      pinnedCount: pinned.length,
    };
  }, [rankedDebates, pinnedIds]);

  const activeDebateSpaceId = (debateId: string | null) => {
    const debate = debateId ? debates.find(candidate => ID.equals(candidate.id, debateId)) : undefined;
    return debate ? spaceOf(debate) : spaceId;
  };

  // State-backed so children re-render once the scroll container mounts and can
  // observe against it as their IntersectionObserver root — a plain ref would
  // leave them with the initial null (i.e. the viewport).
  const [scrollEl, setScrollEl] = React.useState<HTMLDivElement | null>(null);
  // An anchored feed starts active on the anchor so the linked debate is the one
  // that autoplays, before any IntersectionObserver has fired.
  const [activeId, setActiveId] = React.useState<string | null>(initialDebateId ?? null);
  // GEO-3973. The full-screen viewer opens on the full debate, as the prototype's `openFull` does,
  // and keeps whichever mode the viewer switched to as they step through the queue.
  const [viewerMode, setViewerMode] = React.useState<DebateMediaMode>('full');
  const lastObservedDebate = React.useRef<string | null>(null);
  const lastScrollIntent = React.useRef(-Infinity);
  const activateVisibleDebate = (debateId: string) => {
    setActiveId(debateId);
    if (initialDebateId != null && !ID.equals(debateId, initialDebateId)) pageOutcome?.movedOn();
    if (lastObservedDebate.current === debateId) return;
    const previousDebateId = lastObservedDebate.current;
    lastObservedDebate.current = debateId;
    try {
      capture('debate_navigation', {
        measurement_version: 'growth-v2',
        debate_id: debateId,
        previous_debate_id: previousDebateId,
        navigation_id: crypto.randomUUID(),
        trigger: performance.now() - lastScrollIntent.current < 2000 ? 'manual' : 'unknown',
        navigation_surface: 'debate_feed',
      });
    } catch {
      /* Navigation must work without analytics. */
    }
  };
  /*
   * Which panel is open — held in `debateFeedPanelAtom` rather than here, so it joins the app's one
   * panel slot. Which panel, not which debate it was opened from: both describe the debate being
   * watched, so they follow the feed as it scrolls rather than staying pinned to the one whose
   * button was pressed.
   */
  const openPanel = useAtomValue(debateFeedPanelAtom);
  const setFeedPanel = useSetAtom(openDebateFeedPanelAtom);

  // Cleared on unmount, which `useState` did for free; otherwise the panel reopens with the next feed.
  // Not on a pathname change: the URL follows the debate being watched as the feed scrolls.
  const store = useStore();
  React.useEffect(
    () => () => {
      if (store.get(debateFeedPanelAtom)) store.set(debateFeedPanelAtom, null);
    },
    [store]
  );

  // The media lookups gate rendering, so the feed is still loading until they settle — otherwise it
  // flashes "no debates" and strands a valid anchor.
  // Waiting on the ranking too, so the feed doesn't paint in recency order and then resequence
  // itself underneath someone who has already started scrolling.
  // `anchorQuery` is part of the load: without it the feed reaches `anchorMissing` while the
  // direct fetch is still in flight and falls back anyway, which is the bug.
  const isLoading = listLoading || anchorQuery.isLoading || mediaLoading || bestOrderLoading;

  const anchorPresent = React.useMemo(
    () => initialDebateId == null || debates.some(debate => ID.equals(debate.id, initialDebateId)),
    [debates, initialDebateId]
  );

  const anchorUnresolved = initialDebateId != null && !anchorPresent;

  // A 404 is the exception to the rule below: it is a definitive answer, not a failed lookup. The
  // debate is not there -- it never existed, or it has been hidden (GEO-2785, which makes every
  // by-id route read as absent). Treating that as "unknown" would hold the feed on an error state
  // for a debate that is deliberately gone, so it falls through to `anchorMissing` and the
  // caller's fallback view instead.
  const anchorGone = anchorQuery.error instanceof GeoChatRequestError && anchorQuery.error.status === 404;
  // Of those, the one that means "removed": geo-chat's own `debate_not_found` for an id it minted.
  const anchorRemoved =
    anchorGone &&
    initialDebateId != null &&
    anchorQuery.error instanceof GeoChatRequestError &&
    isRemovedDebateAnswer(initialDebateId, anchorQuery.error.status, anchorQuery.error.code);

  // An anchor absent after a failed lookup is *unknown*, not missing: falling
  // back would misread a transient readiness/query error as "this debate has no
  // video", so the feed stays up and shows its own error state instead.
  const anchorErrored =
    anchorUnresolved && !isLoading && !anchorGone && (mediaError || listError != null || anchorQuery.error != null);

  // Hold an anchored feed until the anchor itself is ready: the per-debate
  // readiness lookups resolve one at a time, so painting the partial list would
  // open the feed on whichever debate resolved first and then reorder underneath
  // the viewer once the anchor's lookup lands — landing them on the wrong video.
  // Only the anchor's own readiness gates; other debates may still be resolving.
  // The same hold applies while errored — the anchor can't render, and starting
  // the feed on some other debate is exactly the wrong-video landing.
  const anchorPending = anchorUnresolved && (isLoading || anchorErrored);

  // One message at a time, most specific first. A readiness lookup that failed has to read as an
  // error, not "none yet" — the debate list itself loaded fine, so its own error state can't say so.
  const emptyMessage = isLoading
    ? 'Loading debates…'
    : listError instanceof Error
      ? `Could not load debates: ${listError.message}`
      : mediaError
        ? 'Could not check which debates are ready to watch. Try again shortly.'
        : 'No debates to watch yet. Start one from the Claims tab.';

  // Anchored to a debate that isn't in this space's feed (space not registered for debates, or the
  // debate isn't watchable)? Fall back to the caller's view instead of stranding the visitor on the
  // feed's "space not found" error. Only applies when a fallback is supplied (the entity page); the
  // Debates tab passes none and keeps its own empty/error states. Requires a clean read — an
  // errored lookup holds the feed's error state above rather than falling back.
  const anchorMissing = anchorUnresolved && !isLoading && !anchorErrored;

  // Tell the app shell it's hosting a viewport-filling takeover, so a Debate entity page —
  // whose route `Main` can't recognise as full-width — drops its page chrome. Not set on the
  // fallback path, where an ordinary entity page renders and does want that chrome. A layout
  // effect so the padded layout is never painted, only to snap away a frame later.
  const showsRemovedView = anchorMissing && anchorRemoved && removedView != null;
  const rendersFeed = !(anchorMissing && fallback != null) && !showsRemovedView;
  const setDebateFullscreenActive = useSetAtom(debateFullscreenActiveAtom);
  React.useLayoutEffect(() => {
    if (!rendersFeed) return;
    setDebateFullscreenActive(true);
    return () => setDebateFullscreenActive(false);
  }, [rendersFeed, setDebateFullscreenActive]);

  // An unanchored feed has nothing fixed at the top, so its first paint has to be its final order:
  // painting whichever debates' readiness came back first, then ranking the rest in above them, is
  // the drift described at `pinnedIds`. Only until something is pinned — after that the order on
  // screen is held by the pin, and a later lookup (a refetch adding a debate) must not blank it.
  const orderPending = initialDebateId == null && mediaLoading && pinnedIds.length === 0;

  // Memoised because both branches build a new array: the effect below is keyed on this, and an
  // unmemoised ternary re-ran it on every render.
  const visibleDebates = React.useMemo(
    () => (anchorPending || orderPending ? [] : debates.slice(0, visibleCount)),
    [anchorPending, orderPending, debates, visibleCount]
  );

  // Gated on what's actually on screen rather than on `debates`: that inherits the anchor
  // hold above, and holds the nudge back while the media lookups land one at a time and
  // the list re-sorts underneath the viewer. Nothing to nudge toward with one debate.
  // On the Debate page the claim's content is what lies below (GEO-3869), when there is any.
  const linkedDebate = linkedOnly ? (visibleDebates[0] ?? null) : null;
  const belowContent = linkedDebate && belowLinkedDebate ? belowLinkedDebate(linkedDebate) : null;
  const scrollHint = useDebateScrollHint(!isLoading && (visibleDebates.length > 1 || belowContent != null));
  // Scrolled down into that content, the debate pauses, as it would on moving to the next debate in
  // a feed, and picks up again on coming back to it.
  const [linkedInView, setLinkedInView] = React.useState(true);

  // Keep an active debate whenever the list is non-empty — including when a
  // refetch, pagination, or space switch drops the current activeId out of view,
  // which would otherwise leave nothing active or autoplaying. While the anchor
  // is pending nothing renders, so don't let a partial list steal the anchor's
  // active slot before it appears.
  React.useEffect(() => {
    if (visibleDebates.length === 0) return;
    if (!activeId || !visibleDebates.some(debate => debate.id === activeId)) {
      setActiveId(visibleDebates[0].id);
    }
  }, [activeId, visibleDebates]);

  // Which debate the viewer is on, so the one after it can preload its recordings.
  // -1 when nothing is active yet, which preloads nothing rather than the first item.
  const activeIndex = visibleDebates.findIndex(debate => debate.id === activeId);

  // On the debate page, the cards after the linked debate wait for it to start (GEO-3604). Their
  // stills, signed URLs and buffering otherwise share a cold phone's first seconds of bandwidth
  // with the one debate on screen. Released once it plays, is refused, fails, or the backstop runs
  // out, and only ever held while the linked debate is the one being watched.
  const holdsForLinkedStart = surface === 'debate-page' && initialDebateId != null;
  const [linkedStarted, setLinkedStarted] = React.useState(!holdsForLinkedStart);
  React.useEffect(() => {
    if (linkedStarted) return;
    const timer = window.setTimeout(() => setLinkedStarted(true), LINKED_START_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [linkedStarted]);
  const onLinkedPlaybackState = React.useCallback(
    (state: DebatePagePlayerState) => {
      pageOutcome?.player(state);
      if (state.playing || state.autoplayBlocked || state.error) setLinkedStarted(true);
    },
    [pageOutcome]
  );
  const preloadsAhead =
    linkedStarted || initialDebateId == null || activeId == null || !ID.equals(activeId, initialDebateId);

  // Pin through the active card and the ones preloading after it. Only ever grows, and only as the
  // viewer moves on — what follows the pinned run is still the live ranking. See `pinnedIds`.
  // Capped at what is rendered, or a feed shorter than the window would re-pin forever.
  const pinThrough = activeIndex < 0 ? 0 : Math.min(activeIndex + PRELOAD_AHEAD + 1, visibleDebates.length);
  // Compared with the pins still in the listing, not every id ever pinned: debates that dropped out
  // would otherwise count towards a run that no longer covers the cards they were holding. Rebuilt
  // from what is on screen, so those ids are compacted away as it extends.
  React.useEffect(() => {
    if (pinThrough <= pinnedCount) return;
    setPinnedIds(visibleDebates.slice(0, pinThrough).map(debate => debate.id));
  }, [pinThrough, pinnedCount, visibleDebates]);

  // `?modal=comments` (the reply email's Reply, GEO-3381) opens the comments of the debate the link
  // landed on, once the feed is showing it. A debate the feed can't play falls back to its entity
  // page, whose comments are inline: scroll to them there instead. Not by rewriting the URL to
  // `#entity-comments` — the comments section reads the hash once, when it mounts, which is before
  // this runs. Declared before the URL sync below so the trigger is cleared first: that sync writes
  // the debate the feed opened on into the URL, and a later clear would write it back out.
  const commentsLink = useDeepLinkParams(DEEP_LINK_MODALS.comments);
  // A count, not a flag: each arrival of the link scrolls again.
  const [inlineCommentsRequests, setInlineCommentsRequests] = React.useState(0);
  useDeepLinkEffect({
    requested: commentsLink.requested,
    cleanUrl: commentsLink.cleanUrl,
    enabled: !rendersFeed || activeIndex >= 0,
    run: () => (rendersFeed ? setFeedPanel('comments') : setInlineCommentsRequests(n => n + 1)),
  });
  React.useEffect(() => {
    const page = document.scrollingElement;
    if (!inlineCommentsRequests || !(page instanceof HTMLElement)) return;
    return holdCommentsInView(page);
  }, [inlineCommentsRequests]);

  // The URL follows the debate on screen, the way a short-video feed's does: reloading, copying the
  // address bar, or coming Back lands on what was being watched rather than on whichever debate the
  // feed was opened at. `replaceState`, not a push, so Back leaves the feed instead of stepping back
  // through every debate scrolled past. Next keeps its router in step with direct history calls
  // without navigating, so nothing remounts.
  //
  // Our own keys in `history.state` stay (Explore's Back marker on a queue's entry, GEO-3973); Next's
  // must not be passed, or its patched `replaceState` skips syncing the router (see `ownHistoryState`).
  // The queue's Back marker is put back too: a refresh since the page opened (a sign-in) drops it.
  const activeSpaceId = activeDebateSpaceId(activeId);
  const onQueueActiveChange = queue?.onActiveChange;
  const queueHistoryMarker = queue?.historyMarker ?? null;
  React.useEffect(() => {
    if (!activeId || !rendersFeed) return;
    onQueueActiveChange?.(activeId);
    const href = debateFeedHref(window.location, { surface, spaceId: activeSpaceId, debateId: activeId });
    if (href == null) return;
    window.history.replaceState({ ...ownHistoryState(), ...queueHistoryMarker }, '', href);
  }, [activeId, rendersFeed, activeSpaceId, surface, onQueueActiveChange, queueHistoryMarker]);

  // The full-screen viewer's tab title follows the debate on screen with the URL (GEO-3973): the page's
  // metadata named only the one it opened on.
  const activeTitle = queue && activeIndex >= 0 ? viewerDocumentTitle(visibleDebates[activeIndex]!) : null;
  React.useEffect(() => {
    if (activeTitle && rendersFeed) document.title = activeTitle;
  }, [activeTitle, rendersFeed]);

  // A queue asks Explore's feed for its next page as the viewer nears the last debate it holds, so
  // Next keeps going rather than stopping where the reader's Explore page happened to end.
  const nearQueueEnd =
    queue != null && queued.exhausted && activeIndex >= 0 && activeIndex >= debates.length - (PRELOAD_AHEAD + 1);
  const onQueueNearEnd = queue?.onNearEnd;
  React.useEffect(() => {
    if (nearQueueEnd) onQueueNearEnd?.();
  }, [nearQueueEnd, onQueueNearEnd]);

  // Where the linked debate has got to, for the visit's outcome, in the same order the render
  // below decides what to show.
  const anchorSource =
    listedDebates.find(debate => initialDebateId != null && ID.equals(debate.id, initialDebateId)) ?? anchorQuery.data;
  const pageFeedState: DebatePageFeedState = anchorMissing
    ? {
        kind: 'unavailable',
        detail: anchorRemoved
          ? 'removed'
          : anchorGone || !anchorSource
            ? 'not_found'
            : !isWatchableDebate(anchorSource)
              ? 'not_watchable'
              : 'not_processed',
      }
    : anchorErrored
      ? { kind: 'lookup_error' }
      : anchorUnresolved
        ? {
            kind: 'loading',
            stage: listLoading
              ? 'debate_list'
              : anchorQuery.isLoading
                ? 'anchor_lookup'
                : mediaLoading
                  ? 'media_readiness'
                  : 'ranking',
          }
        : { kind: 'shown' };
  // Keyed on its content, so it reports a change of state rather than every render.
  const pageFeedStateKey = JSON.stringify(pageFeedState);
  const latestPageFeedState = React.useRef(pageFeedState);
  latestPageFeedState.current = pageFeedState;
  React.useEffect(() => {
    pageOutcome?.feed(latestPageFeedState.current);
  }, [pageOutcome, pageFeedStateKey]);

  // Runs after all hooks so the early return never skips one.
  if (showsRemovedView) {
    return <>{removedView}</>;
  }
  if (anchorMissing && fallback != null) {
    return <>{fallback}</>;
  }

  const feed = (
    <div
      ref={setScrollEl}
      onWheel={() => {
        lastScrollIntent.current = performance.now();
      }}
      onTouchMove={() => {
        lastScrollIntent.current = performance.now();
      }}
      onKeyDown={event => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', ' '].includes(event.key))
          lastScrollIntent.current = performance.now();
      }}
      className={cx(
        'no-scrollbar [container-type:inline-size] overflow-y-auto overscroll-contain scroll-smooth',
        // The viewer's scroller fills the dialog; the feed's is the viewport less the navbar.
        queue ? 'h-full' : 'h-[calc(100dvh-2.75rem)]',
        // A mandatory snap with one debate in it would pull every scroll back up to the debate.
        !linkedOnly && 'snap-y snap-mandatory'
      )}
      data-debate-page-scroll={linkedOnly ? '' : undefined}
    >
      {visibleDebates.length === 0 && <FeedMessage>{emptyMessage}</FeedMessage>}
      {queue
        ? visibleDebates.map((debate, index) => {
            const linkedHere = initialDebateId != null && ID.equals(debate.id, initialDebateId);
            return (
              <ImmersiveViewerItem
                key={debate.id}
                debate={debate}
                spaceId={spaceOf(debate)}
                active={activeId === debate.id}
                mode={viewerMode}
                onModeChange={setViewerMode}
                initialSeekSeconds={linkedHere ? initialSeekSeconds : null}
                onPlaybackState={linkedHere && (pageOutcome || holdsForLinkedStart) ? onLinkedPlaybackState : undefined}
                preload={
                  preloadsAhead && activeIndex >= 0 && index > activeIndex && index <= activeIndex + PRELOAD_AHEAD
                }
                buffer={preloadsAhead && activeIndex >= 0 && index === activeIndex + 1}
                releaseMedia={activeIndex < 0 || index < activeIndex - 1 || index > activeIndex + PRELOAD_AHEAD}
                root={scrollEl}
                onActivate={() => activateVisibleDebate(debate.id)}
                onPlaybackRequest={() => setActiveId(debate.id)}
                onOpenComments={() => {
                  setActiveId(debate.id);
                  setFeedPanel('comments');
                }}
              />
            );
          })
        : visibleDebates.map((debate, index) => (
            <DebateFeedItem
              key={debate.id}
              debate={debate}
              spaceId={spaceOf(debate)}
              // The debate's own page is already in its space, so the line naming it says nothing there.
              // A queue crosses spaces, so it keeps the line.
              showSpace={surface !== 'debate-page' || queue != null}
              active={activeId === debate.id && (!linkedOnly || linkedInView)}
              linked={initialDebateId != null && ID.equals(debate.id, initialDebateId)}
              initialSeekSeconds={
                initialDebateId != null && ID.equals(debate.id, initialDebateId) ? initialSeekSeconds : null
              }
              // Only the linked debate's card reports: the visit's outcome is about that debate.
              onPlaybackState={
                initialDebateId != null && ID.equals(debate.id, initialDebateId) && (pageOutcome || holdsForLinkedStart)
                  ? onLinkedPlaybackState
                  : undefined
              }
              onStillShown={
                initialDebateId != null && ID.equals(debate.id, initialDebateId) ? pageOutcome?.stillShown : undefined
              }
              // Resolve the next debates' recordings while the viewer is still on this one. Each
              // debate needs two signed URLs, and until they land the player shows "Loading…"
              // instead of a video, which is what makes arriving at a card feel glitchy
              // (GEO-2895).
              //
              // Two ahead for the URLs and headers, one ahead for the data (GEO-2965). The active
              // card now waits until both of its recordings can play, so a card reached cold is a
              // card that waits — and a quick double swipe used to land exactly there, on a card
              // nothing had opened. Headers are cheap; buffering is not, so only the very next card
              // buffers, and nothing further than two ahead is touched at all.
              preload={preloadsAhead && activeIndex >= 0 && index > activeIndex && index <= activeIndex + PRELOAD_AHEAD}
              buffer={preloadsAhead && activeIndex >= 0 && index === activeIndex + 1}
              // The debate a link opened is the one the viewer asked for, so it plays as before; the
              // rest of the feed holds its full recordings until the viewer starts one.
              holdFullPlayback={
                DEBATE_FEED_HOLDS_FULL_PLAYBACK &&
                !(surface === 'debate-page' && initialDebateId != null && ID.equals(debate.id, initialDebateId))
              }
              // Cards stay mounted as the feed grows, so everything outside one behind to the preload
              // window ahead releases its <video> elements (GEO-3067).
              // With no active card (a refetch dropped it), everything stays released until one is chosen.
              releaseMedia={activeIndex < 0 || index < activeIndex - 1 || index > activeIndex + PRELOAD_AHEAD}
              root={scrollEl}
              // Only the debate the viewer is looking at carries the nudge and lifts with it.
              scrollHint={index === 0 ? scrollHint : null}
              onActivate={() => {
                if (linkedOnly) setLinkedInView(true);
                activateVisibleDebate(debate.id);
              }}
              onScrolledAway={linkedOnly ? () => setLinkedInView(false) : undefined}
              firstScreen={linkedOnly}
              // Pressing a debate's own control makes it the active one rather than
              // waiting for the scroll observer: its bar is reachable from 0%
              // visibility but activation needs 60%, so mid-scroll the panel would
              // otherwise open on the debate being scrolled away from.
              onOpenClaims={() => {
                setActiveId(debate.id);
                setFeedPanel('claims');
              }}
              onOpenComments={() => {
                setActiveId(debate.id);
                setFeedPanel('comments');
              }}
              onPlaybackRequest={() => setActiveId(debate.id)}
            />
          ))}
      {!anchorPending && !orderPending && visibleCount < debates.length && (
        <LoadMoreSentinel root={scrollEl} onLoadMore={() => setVisibleCount(count => count + PAGE_SIZE)} />
      )}
      {belowContent}
    </div>
  );

  const activeDebate = visibleDebates.find(debate => debate.id === activeId) ?? null;
  const closePanel = () => setFeedPanel(null);

  const sidePanel =
    openPanel === 'claims' && activeDebate ? (
      <DebateClaimsPanel
        // Keyed, like the comments panel below, so scrolling to the next debate resets the panel —
        // its scroll position belongs to the debate it was set on, and a reused panel carried the
        // old offset onto the next one.
        key={activeDebate.id}
        debate={activeDebate}
        onClose={closePanel}
      />
    ) : openPanel === 'comments' && activeDebate ? (
      // Keyed so scrolling to the next debate resets the panel rather than
      // carrying a half-typed reply across to a different debate's thread.
      <EntityCommentsPanel
        key={activeDebate.id}
        entityId={activeDebate.id}
        spaceId={spaceOf(activeDebate)}
        targetEntityType="debate"
        onClose={closePanel}
      />
    ) : null;

  // Keep the feed in the same tree position whether or not a side panel is open, so
  // toggling the claims/comments panel doesn't remount the players and restart playback.
  // GEO-3973. One step to the neighbouring debate, as a swipe or an arrow key would scroll. Stamped as
  // the viewer's own scroll, so the move it causes reports as `manual`.
  const step = (delta: -1 | 1) => {
    const target = activeIndex < 0 ? undefined : visibleDebates[activeIndex + delta];
    const element = target && scrollEl?.querySelector(`[data-debate-feed-item="${target.id}"]`);
    if (!scrollEl || !element) return;
    lastScrollIntent.current = performance.now();
    scrollEl.scrollTo({
      top: scrollEl.scrollTop + element.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top,
      behavior: 'smooth',
    });
  };

  if (queue) {
    return (
      <ImmersiveViewerShell
        sidePanel={sidePanel}
        labelledBy={activeDebate ? viewerTitleId(activeDebate.id) : undefined}
        hasPrevious={activeIndex > 0}
        hasNext={activeIndex >= 0 && activeIndex < visibleDebates.length - 1}
        onStep={step}
        returnHref={queue.returnHref}
        backToSource={queue.backToSource}
        closeHref={
          activeDebate ? queue.entries.find(entry => ID.equals(entry.debateId, activeDebate.id))?.closeHref : undefined
        }
      >
        {feed}
      </ImmersiveViewerShell>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-2.75rem)] items-stretch md:fixed md:inset-0 md:z-[70] md:h-dvh md:bg-white">
      <div className="relative min-w-0 flex-1">
        {/* Phones only. The feed covers the app navbar there, so it brings its own (GEO-3415); the
            scroller below is the viewport less this bar's 2.75rem on every size. */}
        <DebateFeedMobileBar />
        {feed}
      </div>
      {sidePanel}
    </div>
  );
}

function DebateFeedItem({
  debate,
  spaceId,
  showSpace,
  active,
  linked,
  initialSeekSeconds,
  preload,
  buffer,
  holdFullPlayback,
  releaseMedia,
  root,
  scrollHint,
  onActivate,
  onOpenClaims,
  onOpenComments,
  onPlaybackRequest,
  onPlaybackState,
  onStillShown,
  onScrolledAway,
  firstScreen = false,
}: {
  debate: Debate;
  /** The debate's own space: the page's, or its own in a queue that crosses spaces (GEO-3973). */
  spaceId: string;
  /** Draw the space's line above the claim. Off on the debate's own page. */
  showSpace: boolean;
  active: boolean;
  /**
   * The debate the page's link opened. It starts on the full debate, as the link asked (with its
   * `t`, if any), and its full player is the one the page's outcome follows; the button still
   * switches it to its moments.
   */
  linked: boolean;
  initialSeekSeconds: number | null;
  preload: boolean;
  /** Buffer the recordings too — the card after the active one. See `DebateFeedPlayer`. */
  buffer: boolean;
  /** Hold the full recordings until the viewer starts one. See `DebateFeedPlayer`. */
  holdFullPlayback: boolean;
  releaseMedia: boolean;
  root: HTMLElement | null;
  scrollHint: { isVisible: boolean; isLeaving: boolean } | null;
  onActivate: () => void;
  onOpenClaims: () => void;
  onOpenComments: () => void;
  /** Replay on a debate that is not the active one makes it the active one, like its other controls. */
  onPlaybackRequest: () => void;
  onPlaybackState?: DebatePageOutcome['player'];
  onStillShown?: DebatePageOutcome['stillShown'];
  /** The card has left the screen bar a sliver: on the Debate page, scrolled into the claim below. */
  onScrolledAway?: () => void;
  /**
   * The Debate page's opening screen: the debate fills it, unsnapped, and the claim's content
   * starts just below the fold (GEO-3869).
   */
  firstScreen?: boolean;
}) {
  const itemRef = React.useRef<HTMLElement | null>(null);
  useStillFrameShown(itemRef, onStillShown);
  const { space } = useSpace(spaceId);
  const spaceName = space?.entity.name ?? 'Space';
  const spaceImage = space?.entity.image;
  const share = useDebateShareAction();
  // Comments live on the Debate entity — same query key as the panel, so posting
  // there updates this count without a refetch of our own.
  // Same arguments as the Comments panel's own useComments, so the two share a
  // cache entry and posting there updates this count without a refetch.
  const { totalCount: commentCount } = useComments({ entityId: debate.id, spaceId });
  // Only the debate's editors and debaters, and media admins (GEO-3671), get the "…", and the row
  // makes room for it only then.
  const canRemove = useCanRemoveDebate(debate);
  const canEditMoments = useIsMediaAdmin(debate.id, active);
  const hasMenu = canRemove || canEditMoments;
  // One player in the app (GEO-3812): a debate tapped in the side panel over this feed plays in
  // place of this one, and a click asking this one to play takes playback back.
  const { yielding, reclaim } = useFeedPlaybackYield();

  // Moments or the full debate, as on an Explore card (GEO-3833): moments first, the button at the
  // video's top right to switch, back on the moments once the card leaves the preload window.
  const media = useDebateMediaMode(debate.id, { enabled: !releaseMedia, initialMode: linked ? 'full' : 'moments' });
  const showReel = media.reel !== null && media.mode === 'moments';
  // The linked debate starts on the full debate whatever the read says, so it never waits on it.
  const waitingForMoments = media.pending && !releaseMedia && !linked;
  // Chosen at a moment, the full debate waits for the turns that place it (`useDebateMediaMode`).
  const waitingForStart = media.fullStartPending && !releaseMedia;

  React.useEffect(() => {
    const element = itemRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) onActivate();
          else if (onScrolledAway && entry.intersectionRatio < SCROLLED_AWAY_RATIO) onScrolledAway();
        }
      },
      { root, threshold: onScrolledAway ? [SCROLLED_AWAY_RATIO, 0.6] : [0.6] }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onActivate, onScrolledAway, root]);

  return (
    <section
      ref={itemRef}
      data-debate-feed-item={debate.id}
      // 20px below the navbar, per the design — the media sizing has slack to absorb it, so
      // the card doesn't need to sit flush against the chrome. `md:py-3` still wins on
      // mobile: Tailwind emits variant utilities after unprefixed ones, so no `md:pt-3` needed.
      className={cx(
        'flex items-start justify-center px-4 pt-5',
        // On the Debate page the debate fills the first screen and no more, so what follows it starts
        // just below the fold: the scroller is the viewport less the navbar, in `dvh`, so a phone's
        // browser bars don't move the fold. `min-h` rather than `h` lets a debate taller than the
        // screen push it down; the padding (inside the height) keeps a section's gap below the debate
        // there, and is the room the out-of-flow scroll nudge hangs in.
        firstScreen ? 'min-h-full pb-10 md:pt-3' : 'h-full snap-start md:h-auto md:min-h-full md:py-3'
      )}
    >
      {/* The whole debate lifts with the nudge — media, claim and controls together — so the
          gesture reads as the feed scrolling rather than as one element twitching. Shared
          animation props keep the card and the indicator in step. */}
      <div
        className={cx(
          'relative flex w-[var(--debate-feed-column-width)] min-w-0 flex-col md:w-[var(--debate-feed-phone-column-width)]',
          scrollHint?.isVisible && scrollHintBounceProps.className
        )}
        style={{
          ...(hasMenu ? DEBATE_COLUMN_WIDE_ACTIONS_STYLE : DEBATE_COLUMN_STYLE),
          ...(scrollHint?.isVisible ? scrollHintBounceProps.style : undefined),
        }}
      >
        {/* One card: the videos, then the claim they argue and the reader's side on it (GEO-3454).
            The frame is the card's, so the player draws none of its own. */}
        <div className="flex flex-col overflow-hidden rounded-xl border border-grey-02 bg-white">
          <div
            className="contents"
            onClickCapture={
              yielding
                ? event => {
                    if (clickAsksToPlay(event)) reclaim();
                  }
                : undefined
            }
          >
            {showReel ? (
              <MomentsCardPlayer
                debate={debate}
                moments={media.reel!}
                topSlot={compositeTopSlot(debate.participants)}
                active={active && !yielding}
                mountMedia={!releaseMedia}
                upNext={buffer && !active}
                tapToPlay={false}
                onPlaybackRequest={onPlaybackRequest}
                onShowFullDebate={media.showFull}
                barOverClip
                framed
                surface="debate_feed"
              />
            ) : (
              <DebateFeedPlayer
                debate={debate}
                // While the moments read is out, the player shows its stills and loads nothing, so
                // the card does not sign two recordings and then swap them for clips.
                active={active && !yielding && !waitingForMoments && !waitingForStart}
                preload={preload && !waitingForMoments && !waitingForStart}
                buffer={buffer && !waitingForMoments && !waitingForStart}
                // Chosen with the button, the full debate plays at once and from the moment the
                // viewer was on: they asked for it.
                holdFullPlayback={holdFullPlayback && !media.fullChosen}
                releaseMedia={releaseMedia || waitingForMoments || waitingForStart}
                initialSeekSeconds={media.fullChosen ? media.fullStartSeconds : initialSeekSeconds}
                framed
                onOpenClaims={onOpenClaims}
                onPlaybackRequest={onPlaybackRequest}
                onPlaybackState={onPlaybackState}
                topRight={
                  media.reel ? (
                    <DebateMediaModeToggle mode="full" onChange={mode => mode === 'moments' && media.showMoments()} />
                  ) : undefined
                }
              />
            )}
          </div>
          <DebateClaimFooter
            claim={debate.claim}
            // The cards the feed is about to reach read theirs too, so a side is there to take
            // the moment one arrives.
            enabled={active || preload}
            meta={showSpace ? <DebateMeta spaceId={spaceId} spaceName={spaceName} spaceImage={spaceImage} /> : null}
            title={<DebateClaimTitle claim={debate.claim} />}
            actions={
              <DebateInteractionBar
                commentCount={commentCount}
                onComment={onOpenComments}
                onShare={share.onOpen}
                shareOpen={share.open}
                variant="circles"
                overflow={
                  hasMenu ? (
                    <span className="md:hidden">
                      <DebateOverflowMenu debate={debate} canRemove={canRemove} canEditMoments={canEditMoments} />
                    </span>
                  ) : null
                }
              />
            }
            wideActions={hasMenu}
            className="px-4 pb-4"
          />
        </div>
        {/* `top-full` hangs it just below the debate without taking part in the column's
            height, which the media sizing has no room to spare for. */}
        {scrollHint?.isVisible && (
          <DebateScrollHint leaving={scrollHint.isLeaving} className="absolute inset-x-0 top-full mt-4" />
        )}
      </div>
      <DebateShareDialog
        open={share.open}
        onOpenChange={share.onOpenChange}
        debate={debate}
        spaceId={spaceId}
        openerRef={share.openerRef}
      />
    </section>
  );
}

/**
 * Lines the claim title shows before it is cut off.
 *
 * Must agree with the `line-clamp-2` literal on the heading below — Tailwind only emits classes it
 * can read as literals, so the class cannot be built from this and the two are kept together
 * instead. If one changes, change both.
 */
const CLAIM_CLAMP_LINES = 2;

/** The space the debate is in. */
function DebateMeta({
  spaceId,
  spaceName,
  spaceImage,
}: {
  spaceId: string;
  spaceName: string;
  spaceImage?: string | null;
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      {/* `min-w-0` again on the anchor: the truncation chain runs parent → anchor → text, and
          a link left at its default `min-width: auto` would refuse to shrink and overflow
          the row instead of ellipsing the name. */}
      <Link href={NavUtils.toSpace(spaceId)} className="flex min-w-0 items-center gap-1.5 hover:underline">
        <span className="block size-4 shrink-0 overflow-hidden rounded-full bg-grey-02">
          <Avatar avatarUrl={spaceImage} value={spaceName} size={16} />
        </span>
        <Text as="span" variant="metadata" color="text" className="truncate !leading-[13px] !tracking-[-0.35px]">
          {spaceName}
        </Text>
      </Link>
    </div>
  );
}

/**
 * The claim being debated, as the card's title, set in the explore card's type since the two now
 * share the rest of their anatomy. Two lines, which is what the column's height budget reserves;
 * the whole claim is on hover when it runs longer. Opening the title shows the claim in the
 * entity panel, which becomes a bottom sheet on phones, just like Explore.
 */
function DebateClaimTitle({ claim }: { claim: Debate['claim'] }) {
  const { claim: text, claim_entity_id: claimEntityId, space_id: spaceId } = claim;
  const [claimElement, setClaimElement] = React.useState<HTMLHeadingElement | null>(null);
  const openClaim = useOpenClaimInSidePanel();

  const isClaimOverflowing = useLineClampOverflow(claimElement, {
    maxLines: CLAIM_CLAMP_LINES,
    contentKey: text,
  });

  return (
    <h2
      ref={setClaimElement}
      title={isClaimOverflowing ? text : undefined}
      className={cx(
        EXPLORE_CARD_TITLE_CLASS_NAME,
        'line-clamp-2 text-pretty has-[a:focus-visible]:outline-2 has-[a:focus-visible]:outline-offset-2 has-[a:focus-visible]:outline-(--focus-ring-color,var(--color-text))'
      )}
    >
      <Link
        href={NavUtils.toEntity(spaceId, claimEntityId)}
        entityId={claimEntityId}
        spaceId={spaceId}
        className="hover:underline focus-visible:outline-none"
        data-entity-side-panel-opener=""
        data-debate-claim-title=""
        {...observePanelNavigation(event => {
          if (event.defaultPrevented || isModifiedClick(event)) return;
          event.preventDefault();
          openClaim(claim);
        })}
      >
        {text}
      </Link>
    </h2>
  );
}

function LoadMoreSentinel({ root, onLoadMore }: { root: HTMLElement | null; onLoadMore: () => void }) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) onLoadMore();
      },
      { root, rootMargin: '200px' }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [onLoadMore, root]);
  return <div ref={ref} className="h-4" aria-hidden="true" />;
}

function FeedMessage({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center px-4">
      <Text color="grey-04">{children}</Text>
    </div>
  );
}

function completedTime(debate: Debate) {
  const value = debate.completed_at ?? debate.started_at ?? debate.created_at;
  return value ? new Date(value).getTime() : 0;
}
