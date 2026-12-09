/**
 * What happened to one visit to a debate's page, as a single event (GEO-3074).
 *
 * The playback events (`debate_exposed`, `debate_playback_interval`) only start once a card's
 * videos are ready, so a visit that fails before then leaves no trace at all, and one that fails
 * after it leaves an absence that reads the same whatever the cause. A visit's outcome is either
 * known the moment the linked debate plays, or only when the visitor leaves; this records it once,
 * at whichever comes first, with the stage it had reached.
 */

/** What the feed is still waiting on before it can show the linked debate. */
export type DebatePageLoadStage = 'debate_list' | 'anchor_lookup' | 'media_readiness' | 'ranking';

export type DebatePageFeedState =
  | { kind: 'loading'; stage: DebatePageLoadStage }
  /**
   * The debate cannot be watched here. `removed` is geo-chat's answer that the debate was removed
   * (GEO-2785) and the page shows its removed state; the rest fall back to the plain entity page.
   */
  | { kind: 'unavailable'; detail: 'not_found' | 'not_watchable' | 'not_processed' | 'removed' }
  /** A lookup failed, so the feed shows its error state instead of the debate. */
  | { kind: 'lookup_error' }
  /** The linked debate's card is rendered. */
  | { kind: 'shown' };

export type DebatePagePlayerState = {
  ready: boolean;
  playing: boolean;
  autoplayBlocked: boolean;
  error: boolean;
  /**
   * Both URLs are in hand and the card is waiting for both recordings to be able to play before it
   * starts either (GEO-2965). Deliberately not folded into `ready`, which keeps meaning "URLs in
   * hand" so `ready_ms` and `media_loading` read the same before and after the hold existed.
   */
  pairHeld?: boolean;
  /** The viewer paused it: a stopped debate the player will not start on its own (the viewer's transport, GEO-3973). */
  userPaused?: boolean;
};

export type DebatePageNotPlayedReason =
  | 'loading'
  | 'unavailable'
  | 'lookup_error'
  | 'media_loading'
  | 'autoplay_blocked'
  | 'playback_error'
  | 'not_started'
  | 'scrolled_away';

export type DebatePageLeave = 'hidden' | 'pagehide' | 'unmount';

/**
 * How the visit relates to the document's navigation (GEO-3604). On a `landing` visit `now()` counts
 * from the link being opened; on `in_app` it counts from an earlier page, so `*_nav_ms` are null.
 */
export type DebatePageNavigation = {
  entry: 'landing' | 'in_app';
  /** `PerformanceNavigationTiming.type`: `navigate`, `reload`, `back_forward` or `prerender`. */
  type: string | null;
  /** When a prerendered page was shown, on `now()`'s clock; the visitor's wait starts there. 0 otherwise. */
  activationStart: number;
};

type Emit = (properties: Record<string, unknown>) => void;

export function createDebatePageOutcome({
  debateId,
  emit,
  now,
  navigation = null,
  startedVisible = true,
  userActivated = () => null,
}: {
  debateId: string;
  emit: Emit;
  now: () => number;
  navigation?: DebatePageNavigation | null;
  /** Whether the page was visible when the visit began. In-app browsers may load it before showing it. */
  startedVisible?: boolean;
  /** Whether the page has had a user gesture (`navigator.userActivation.hasBeenActive`), null where unknown. */
  userActivated?: () => boolean | null;
}) {
  const startedAt = now();
  let feed: DebatePageFeedState = { kind: 'loading', stage: 'debate_list' };
  let player: DebatePagePlayerState | null = null;
  let shownAt: number | null = null;
  let readyAt: number | null = null;
  // A play with `blocked_ms` set came after a refusal, so the visitor started it (GEO-3602).
  let blockedAt: number | null = null;
  let activatedAtBlock: boolean | null = null;
  let touchedAt: number | null = null;
  let visibleAt: number | null = startedVisible ? startedAt : null;
  let stillAt: number | null = null;
  let movedOn = false;
  let done = false;

  const elapsed = (at: number | null) => (at === null ? null : Math.max(0, Math.round(at - startedAt)));
  /** From the moment the link was opened. Only on a landing visit, the one place that clock means that. */
  const sinceNavigation = (at: number | null) =>
    at === null || navigation?.entry !== 'landing' ? null : Math.max(0, Math.round(at - navigation.activationStart));

  const send = (properties: Record<string, unknown>) => {
    done = true;
    try {
      emit({
        // Not `measurement_version`: the collector rejects any event carrying that key unless it is
        // `growth-v2` with a measurement contract, and this event has none, so every one was dropped.
        outcome_version: 'debate-page-v1',
        debate_id: debateId,
        shown_ms: elapsed(shownAt),
        ready_ms: elapsed(readyAt),
        still_ms: elapsed(stillAt),
        // GEO-3604: the same moments on the visitor's clock, which starts when the link was opened.
        // `started_ms` is when the feed began counting, i.e. what the `*_ms` fields above leave out.
        entry: navigation?.entry ?? null,
        navigation_type: navigation?.type ?? null,
        started_ms: sinceNavigation(startedAt),
        still_nav_ms: sinceNavigation(stillAt),
        shown_nav_ms: sinceNavigation(shownAt),
        ready_nav_ms: sinceNavigation(readyAt),
        // A blocked autoplay's ready-to-tap frame: the still is up and only a tap will start it.
        blocked_nav_ms: sinceNavigation(blockedAt),
        // GEO-3602: what separates a refused autoplay from a visitor who started it.
        blocked_ms: elapsed(blockedAt),
        activated_at_block: activatedAtBlock,
        touched_ms: elapsed(touchedAt),
        touched_nav_ms: sinceNavigation(touchedAt),
        started_visible: startedVisible,
        visible_ms: elapsed(visibleAt),
        visible_nav_ms: sinceNavigation(visibleAt),
        activated: userActivated(),
        ...properties,
      });
    } catch {
      /* Telemetry cannot interrupt playback. */
    }
  };

  /** Why the visit has not played, from the furthest stage it reached. */
  const reason = (): { reason: DebatePageNotPlayedReason; detail: string | null } => {
    if (movedOn) return { reason: 'scrolled_away', detail: null };
    if (feed.kind === 'loading') return { reason: 'loading', detail: feed.stage };
    if (feed.kind === 'unavailable') return { reason: 'unavailable', detail: feed.detail };
    if (feed.kind === 'lookup_error') return { reason: 'lookup_error', detail: null };
    if (player?.error) return { reason: 'playback_error', detail: null };
    if (!player?.ready) return { reason: 'media_loading', detail: null };
    if (player.autoplayBlocked) return { reason: 'autoplay_blocked', detail: null };
    // Still `not_started`, which is what this state was before the hold existed: URLs in hand, no
    // confirmed start. The detail only says which part of not-starting it was.
    if (player.pairHeld) return { reason: 'not_started', detail: 'pair_hold' };
    return { reason: 'not_started', detail: null };
  };

  return {
    feed(next: DebatePageFeedState) {
      if (done) return;
      feed = next;
      if (next.kind === 'shown' && shownAt === null) shownAt = now();
    },
    player(next: DebatePagePlayerState) {
      if (done) return;
      player = next;
      if (next.ready && readyAt === null) readyAt = now();
      if (next.autoplayBlocked && blockedAt === null) {
        blockedAt = now();
        activatedAtBlock = userActivated();
      }
      if (next.playing) {
        const at = now();
        send({
          outcome: 'played',
          played_ms: elapsed(at),
          played_nav_ms: sinceNavigation(at),
          left_via: null,
          reason: null,
          detail: null,
        });
      }
    },
    /** The linked debate's still frames have painted, at `at` on `now()`'s clock (possibly before this was created). */
    stillShown(at: number) {
      if (done || stillAt !== null) return;
      stillAt = at;
    },
    /** The visitor's first touch or press anywhere on the page. */
    touched() {
      if (done || touchedAt !== null) return;
      touchedAt = now();
    },
    /** The page became visible. Only the first time counts. */
    visible() {
      if (done || visibleAt !== null) return;
      visibleAt = now();
    },
    /** Another debate became the active one before this one played. */
    movedOn() {
      if (done) return;
      movedOn = true;
    },
    leave(via: DebatePageLeave) {
      if (done) return;
      const at = now();
      send({
        outcome: 'not_played',
        played_ms: null,
        played_nav_ms: null,
        left_via: via,
        ...reason(),
        left_ms: elapsed(at),
        left_nav_ms: sinceNavigation(at),
      });
    },
  };
}
