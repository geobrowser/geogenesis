/**
 * The pure parts of the full-screen viewer opened from Explore (GEO-3973), as the prototype's
 * `#immersive` viewer computes them (`momentAtTime`, `updateSeek`, `revealOverlay`,
 * `updateOverlayClock` in its app.js).
 */

/** How long the vote overlay stays up in Full debate mode before it fades: the prototype's 7 s. */
export const OVERLAY_VISIBLE_MS = 7000;
/** The longest step one clock tick may take off the overlay's time, as the prototype caps it. */
export const OVERLAY_TICK_CAP_MS = 200;

/** A moment's spoken range on the clock the viewer plays, in seconds. */
export type MomentSpan = { start: number; end: number };

/**
 * The moment playing at `time`: the one whose range holds it, or else the latest one that started
 * before it (the first when none has). Moments are in play order, which is not time order.
 */
export function momentAtTime(moments: readonly MomentSpan[], time: number): number {
  const inside = moments.findIndex(moment => time >= moment.start && time < moment.end);
  if (inside >= 0) return inside;
  let index = 0;
  let latest = -Infinity;
  moments.forEach((moment, i) => {
    if (moment.start <= time && moment.start > latest) {
      index = i;
      latest = moment.start;
    }
  });
  return index;
}

/** "mm:ss", zero-padded to five characters as the prototype's timecode is; hours run on as minutes. */
export function viewerTimecode(seconds: number): string {
  const whole = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
}

/**
 * What keeps the overlay up whatever its clock says: the prototype's `keep`. The viewer voted on
 * the claim in it, focus is inside it, the viewer paused, or a landscape phone docks it under the
 * video where it covers nothing.
 */
export type OverlayKeep = { voted: boolean; focused: boolean; paused: boolean; docked: boolean };

export type OverlayClock = { remainingMs: number; lastTickMs: number };

/** Up again, for its full time: a new moment, a seek, a tap on the video, a mode switch. */
export function revealOverlay(nowMs: number): OverlayClock {
  return { remainingMs: OVERLAY_VISIBLE_MS, lastTickMs: nowMs };
}

/**
 * One tick of the overlay's clock. It runs down only in Full debate mode, while the debate plays
 * and nothing keeps it (`OverlayKeep`); in Moments mode the claim stays up. Returns the new clock
 * and whether the overlay is away.
 */
export function tickOverlay(
  clock: OverlayClock,
  nowMs: number,
  { fullMode, playing, keep }: { fullMode: boolean; playing: boolean; keep: OverlayKeep }
): { clock: OverlayClock; away: boolean } {
  const kept = keep.voted || keep.focused || keep.paused || keep.docked;
  const elapsed = Math.max(0, Math.min(OVERLAY_TICK_CAP_MS, nowMs - clock.lastTickMs));
  const remainingMs = fullMode && !kept && playing ? clock.remainingMs - elapsed : clock.remainingMs;
  return { clock: { remainingMs, lastTickMs: nowMs }, away: fullMode && !kept && remainingMs <= 0 };
}

/** The same claim, however geo-chat and the graph spaced or cased it. */
export function sameClaimText(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const norm = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
  return norm(a) === norm(b);
}

/**
 * The tab's title for a debate the viewer steps to: the Debate entity's Name as the publisher writes
 * it (`debatePublishName`, "<claim> | <A> vs. <B>"), which is what the page's own metadata puts there
 * for the debate it opened on. The URL follows each step with `replaceState`, which leaves the title
 * alone, so the viewer sets it.
 */
export function viewerDocumentTitle(debate: {
  claim: { claim: string };
  participants?: readonly { participant_slot: number; display_name: string | null }[] | null;
}): string {
  const names = [...(debate.participants ?? [])]
    .sort((a, b) => a.participant_slot - b.participant_slot)
    .map(participant => participant.display_name?.trim() || 'Anonymous');
  const claim = debate.claim.claim.trim();
  return names.length > 0 ? `${claim} | ${names.join(' vs. ')}` : claim;
}

/** The id of a debate's title in the viewer, which names the dialog while that debate is shown. */
export function viewerTitleId(debateId: string) {
  return `viewer-title-${debateId}`;
}
