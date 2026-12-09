import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { normId } from '~/core/utils/norm-id';

import type { ExploreFeedItem } from './explore-card-item';
import { EXPLORE_PAGE_SIZE } from './explore-constants';
import { EXPLORE_MIX } from './explore-diversity';
import type { ExploreTrendingTopic } from './explore-trending-topics';

/**
 * GEO-3964. The rows Explore renders with the `exploreRedesign` flag on: the debate feed's own items,
 * in its own order, with text cards (claims and topics from `/api/explore/feed/inserts`) placed
 * between them.
 *
 * APPEND-ONLY (A/C contract item 2). A row already composed never changes or moves:
 *
 * - Each gap is decided once, recorded in the ledger, and rebuilt from the ledger on every later
 *   compose. A slot is keyed by the feed index it follows, and the ledger keeps the rows it was
 *   decided on: while the feed shows those rows, every text card stays where it was, whatever
 *   replaced the pages (a refetch, the reader's own page after signing in or out, a placeholder).
 * - Where the rows differ from the ones a gap was decided on, that gap and every later one are
 *   decided again (the cards beside them changed anyway), so the rules below always hold.
 * - A gap is decided from the inserts that have arrived by then. Inserts that arrive later join the
 *   queue and fill later gaps ("late inserts roll forward").
 * - The gap after the last loaded feed row stays open until the next row is known, so a text card
 *   never lands next to a non-debate row the next page opens with.
 * - Rule (b) holds across what stays: a kept card that a replaced row now shows or argues is decided
 *   again, from its own gap. Rows on pages past the decided ones never reopen a kept gap.
 * - A gap holding another card (a past call, `closedGaps`) is text for the adjacency rule: no text
 *   card is placed there, and a kept one there is left out while that card shows.
 *
 * Pure: the ledger is an input and an output, and nothing reads a clock or the DOM.
 */

export type ExploreTextKind = 'claim' | 'topic';

export type ExploreRow =
  | {
      kind: 'item';
      item: ExploreFeedItem;
      /** Index in the debate feed's own list. */
      index: number;
      /** Decided in a batch that placed at least one text card: analytics appends `+mix.1` at emit time. */
      mixed: boolean;
    }
  | { kind: 'text'; item: ExploreFeedItem; textKind: ExploreTextKind; afterIndex: number }
  /** GEO-3970. A trending strip, directly above the topic card that follows feed row `afterIndex`. */
  | { kind: 'trending'; topics: readonly ExploreTrendingTopic[]; afterIndex: number };

/**
 * Chips the trending strip shows: two rows of four, as the prototype draws them. Kept here, with the
 * composer the browser runs, so client code never imports the server's gaia query module.
 */
export const TRENDING_TOPICS_SHOWN = 8;

/** Fewer chips than this and there is no strip: two rows need two chips each. */
export const TRENDING_TOPICS_MIN = 4;

/**
 * A strip's chips, and where in the trending list the next strip starts (past the last chip this one
 * looked at, unwrapped).
 */
export type ExploreTrendingStrip = { readonly topics: readonly ExploreTrendingTopic[]; readonly end: number };

export type ExploreRowLedger = {
  /** What the ledger belongs to (the debate query key). A different key starts a fresh ledger. */
  readonly key: string;
  /** How many gaps (the gap after feed row i, for i below this) have been decided. */
  readonly decidedThrough: number;
  /** Debate rows since the last text row (a card, a feed claim, a call), carried to the next gap. */
  readonly sinceText: number;
  /** The kind of the last card placed, and how many of that kind ran in a row. */
  readonly lastKind: ExploreTextKind | null;
  readonly kindRun: number;
  /** Text card per decided gap, by the index of the feed row it follows. */
  readonly slots: ReadonlyMap<number, { item: ExploreFeedItem; kind: ExploreTextKind }>;
  /** Feed rows decided in a batch that placed text. */
  readonly mixedRows: ReadonlySet<number>;
  /** Insert ids taken or passed over (shown, a loaded debate's claim, seen). Never offered again. */
  readonly consumed: ReadonlySet<string>;
  /** The feed rows the decided gaps were decided on (rows 0 to `decidedThrough`), by normalized id. */
  readonly rowIds: readonly string[];
  /**
   * GEO-3970. Decided with each topic slot, as the prototype draws one above every topic card: the
   * strip above that slot's card (its chips frozen), or null for none, by the slot's feed index.
   */
  readonly trending?: ReadonlyMap<number, ExploreTrendingStrip | null>;
};

export function emptyExploreRowLedger(key: string, mix: ExploreMix = EXPLORE_MIX): ExploreRowLedger {
  return {
    key,
    decidedThrough: 0,
    ...startRhythm(mix),
    slots: new Map(),
    mixedRows: new Set(),
    consumed: new Set(),
    rowIds: [],
  };
}

type RhythmState = { sinceText: number; lastKind: ExploreTextKind | null; kindRun: number };

function startRhythm(mix: ExploreMix): RhythmState {
  // A run already at the cap makes the gap after the lead take a card.
  return { sinceText: mix.firstTextAfterLead ? mix.maxDebatesWithoutText - 1 : 0, lastKind: null, kindRun: 0 };
}

function afterCard(state: RhythmState, kind: ExploreTextKind): RhythmState {
  return { sinceText: 0, lastKind: kind, kindRun: kind === state.lastKind ? state.kindRun + 1 : 1 };
}

const otherKind = (kind: ExploreTextKind): ExploreTextKind => (kind === 'claim' ? 'topic' : 'claim');

/**
 * A number in [0, 1) that depends only on its parts (FNV-1a, then a final mix), so a gap decides the
 * same way on every compose, in every browser.
 */
export function seededUnit(...parts: readonly string[]): number {
  let hash = 0x811c9dc5;
  for (const part of parts) {
    for (let i = 0; i < part.length; i += 1) {
      hash ^= part.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    // A separator, so ('ab', 'c') and ('a', 'bc') differ.
    hash ^= 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 2 ** 32;
}

/**
 * The chance an open gap takes a card before the run cap forces one. A run of debates without text
 * ends at the k-th gap with chance p·(1−p)^(k−1), or at the cap; its mean length is
 * 1 + q + … + q^(cap−1) with q = 1 − p, which is set to `1 / textPerDebate`.
 */
export function exploreGapChance(mix: ExploreMix = EXPLORE_MIX): number {
  const target = 1 / mix.textPerDebate;
  const cap = Math.max(1, Math.floor(mix.maxDebatesWithoutText));
  const meanRun = (q: number) => {
    let sum = 0;
    for (let k = 0; k < cap; k += 1) sum += q ** k;
    return sum;
  };
  if (target <= 1) return 1;
  if (target >= meanRun(1)) return 0;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 40; step += 1) {
    const q = (low + high) / 2;
    if (meanRun(q) < target) low = q;
    else high = q;
  }
  return 1 - (low + high) / 2;
}

/**
 * The ledger cut back to its first `keep` gaps: the slots after them are released (their inserts can
 * be offered again) and the rhythm state is replayed over the rows that stay.
 */
function truncateLedger(
  ledger: ExploreRowLedger,
  keep: number,
  feed: readonly ExploreFeedItem[],
  mix: ExploreMix,
  closedGaps: ((index: number) => boolean) | undefined
): ExploreRowLedger {
  const slots = new Map<number, { item: ExploreFeedItem; kind: ExploreTextKind }>();
  const consumed = new Set(ledger.consumed);
  for (const [index, slot] of ledger.slots) {
    if (index < keep) slots.set(index, slot);
    else consumed.delete(normId(slot.item.entityId));
  }
  let rhythm = startRhythm(mix);
  // The same steps as the decide loop in `composeExploreRows`, reading the kept slots instead of
  // deciding. A gap that came up empty leaves the run as it was, there and here.
  for (let index = 0; index < keep; index += 1) {
    if (!isExploreDebate(feed[index]!)) {
      rhythm = { ...rhythm, sinceText: 0 };
      continue;
    }
    rhythm = { ...rhythm, sinceText: rhythm.sinceText + 1 };
    const slot = slots.get(index);
    // A kept slot was an open gap when it was decided, whatever is beside it now.
    if (slot) rhythm = afterCard(rhythm, slot.kind);
    else if (!isExploreDebate(feed[index + 1]!) || (closedGaps?.(index) ?? false)) rhythm = { ...rhythm, sinceText: 0 };
  }
  return {
    key: ledger.key,
    decidedThrough: keep,
    ...rhythm,
    slots,
    mixedRows: new Set([...ledger.mixedRows].filter(index => index < keep)),
    consumed,
    rowIds: keep > 0 ? ledger.rowIds.slice(0, keep + 1) : [],
    // A strip above a released slot is decided again with the slot.
    trending: new Map([...(ledger.trending ?? [])].filter(([index]) => index < keep)),
  };
}

export type ExploreMix = {
  /** Text cards per debate, on average over a long feed. */
  textPerDebate: number;
  /** No more debates than this in a row without a text card, while inserts are there to place. */
  maxDebatesWithoutText: number;
  firstTextAfterLead: boolean;
  firstKind: ExploreTextKind;
  /** The chance a card repeats the last card's kind (claim or topic) instead of switching. */
  kindRepeatChance: number;
  maxSameKindInARow: number;
  holdForFirstInsertsFromRow: number | null;
};

export type ExploreInsertStreams = {
  claims: readonly ExploreFeedItem[];
  topics: readonly ExploreFeedItem[];
};

export function isExploreDebate(item: { types: readonly { id: string }[] }): boolean {
  return item.types.some(type => normId(type.id) === normId(DEBATE_TYPE_ID));
}

/**
 * Text slots one debate page may need from each stream, at the mix's ratio. The kinds only roughly
 * alternate, so a page can lean to one: ask for 60% of its cards from each.
 */
export function exploreInsertsNeededPerPage(mix: ExploreMix = EXPLORE_MIX): number {
  return Math.ceil(EXPLORE_PAGE_SIZE * mix.textPerDebate * 0.6);
}

export type ComposeExploreRowsInput = {
  /** The debate feed's items after hide-seen, `?entry=`, lead pinning and For you dedupe. */
  feed: readonly ExploreFeedItem[];
  /** Every inserts page that has arrived, flattened per stream in arrival order. */
  inserts: ExploreInsertStreams;
  /**
   * The first inserts request has answered or failed, and the feed rows are the reader's own (not a
   * placeholder). Until then, gaps past the hold row wait.
   */
  insertsSettled: boolean;
  ledger: ExploreRowLedger;
  /** Whether a seen card is to be skipped (seen demotion on and this browser has seen it). */
  isSeen?: (entityId: string) => boolean;
  /**
   * GEO-3970. The trending topics where this view shows a strip (null: shown here but none to be
   * had). Undefined where the view has no strip.
   */
  trending?: readonly ExploreTrendingTopic[] | null;
  /**
   * False while the old topic, type or multi-space filters are set, or while the rows are not yet the
   * ones the reader will see: nothing is decided and the ledger comes back unchanged (text cards
   * show only where the rows still match the ones they were decided on).
   */
  enabled?: boolean;
  /**
   * Gaps (by the feed index they follow) that hold another card, e.g. a past call. That card is text
   * for the adjacency rule (A/C contract item 3), so no text card goes there.
   */
  closedGaps?: (index: number) => boolean;
  mix?: ExploreMix;
};

export type ComposeExploreRowsResult = {
  rows: ExploreRow[];
  ledger: ExploreRowLedger;
  /** Unused inserts each stream still has to offer (not taken, not known, not seen). */
  remaining: { claims: number; topics: number };
};

function isUsable(
  item: ExploreFeedItem,
  consumed: ReadonlySet<string>,
  known: ReadonlySet<string>,
  isSeen: ((entityId: string) => boolean) | undefined
): boolean {
  const id = normId(item.entityId);
  return !consumed.has(id) && !known.has(id) && !(isSeen?.(item.entityId) ?? false);
}

export function composeExploreRows({
  feed,
  inserts,
  insertsSettled,
  ledger: previous,
  isSeen,
  trending: trendingInput,
  enabled = true,
  closedGaps,
  mix = EXPLORE_MIX,
}: ComposeExploreRowsInput): ComposeExploreRowsResult {
  // Rule (b): an insert equal to a feed row, or to the claim a loaded debate argued, never shows.
  const known = new Set<string>();
  for (const item of feed) {
    known.add(normId(item.entityId));
    if (item.debateClaim) known.add(normId(item.debateClaim.entityId));
  }

  // A gap stands while both rows beside it are the ones it was decided on. A feed that is only
  // shorter (a page not reloaded yet) keeps the ledger: its rows come back and so do their cards.
  const feedIds = feed.map(item => normId(item.entityId));
  let matching = 0;
  const comparable = Math.min(feedIds.length, previous.rowIds.length);
  while (matching < comparable && feedIds[matching] === previous.rowIds[matching]) matching += 1;
  let keep = previous.decidedThrough;
  if (matching < comparable) {
    keep = Math.max(0, matching - 1);
    // Rule (b) across what stays: rows that replaced decided rows (the old decided range only, so a
    // new page never reopens an earlier one) must not be, or argue, a card kept above them.
    const replaced = new Set<string>();
    for (let index = matching; index < comparable; index += 1) {
      const item = feed[index]!;
      replaced.add(normId(item.entityId));
      if (item.debateClaim) replaced.add(normId(item.debateClaim.entityId));
    }
    for (const [index, slot] of previous.slots) {
      if (index < keep && replaced.has(normId(slot.item.entityId))) keep = index;
    }
  }
  const current = keep < previous.decidedThrough ? truncateLedger(previous, keep, feed, mix, closedGaps) : previous;

  let { decidedThrough } = current;
  let rhythm: RhythmState = { sinceText: current.sinceText, lastKind: current.lastKind, kindRun: current.kindRun };
  let slots = current.slots;
  let mixedRows = current.mixedRows;
  let consumed = current.consumed;
  let trending = current.trending;

  const decideLimit = feed.length - 1;
  const holdFrom =
    !insertsSettled && mix.holdForFirstInsertsFromRow !== null ? mix.holdForFirstInsertsFromRow : Infinity;

  if (enabled && decidedThrough < Math.min(decideLimit, holdFrom)) {
    const nextSlots = new Map(slots);
    const nextConsumed = new Set(consumed);
    const batch: number[] = [];
    const gapChance = exploreGapChance(mix);

    const take = (kind: ExploreTextKind): ExploreFeedItem | null => {
      const stream = kind === 'claim' ? inserts.claims : inserts.topics;
      for (const item of stream) {
        const id = normId(item.entityId);
        if (nextConsumed.has(id)) continue;
        // Taken or passed over, either way never offered again: the choice is made once.
        nextConsumed.add(id);
        if (known.has(id) || (isSeen?.(item.entityId) ?? false)) continue;
        return item;
      }
      return null;
    };

    while (decidedThrough < decideLimit && decidedThrough < holdFrom) {
      const index = decidedThrough;
      decidedThrough += 1;
      batch.push(index);
      // No slot follows a text row, and a text row ends a run of debates.
      if (!isExploreDebate(feed[index]!)) {
        rhythm = { ...rhythm, sinceText: 0 };
        continue;
      }
      rhythm = { ...rhythm, sinceText: rhythm.sinceText + 1 };
      // The row after the gap is text, or another card holds the gap: either ends the run.
      if (!isExploreDebate(feed[index + 1]!) || (closedGaps?.(index) ?? false)) {
        rhythm = { ...rhythm, sinceText: 0 };
        continue;
      }
      // The coin is seeded by the feed and the gap's place in it, not the debate there: a gap decided
      // again (a refetch swapped a debate above it) decides the same way, so rendered cards stay put.
      // A run at the cap takes a card if one is there; a gap that finds none leaves the run going, so
      // the next open gap is due at once.
      const gap = String(index);
      const due = rhythm.sinceText >= mix.maxDebatesWithoutText || seededUnit(current.key, gap, 'gap') < gapChance;
      if (!due) continue;
      const preferred =
        rhythm.lastKind === null
          ? mix.firstKind
          : rhythm.kindRun < mix.maxSameKindInARow && seededUnit(current.key, gap, 'kind') < mix.kindRepeatChance
            ? rhythm.lastKind
            : otherKind(rhythm.lastKind);
      for (const kind of [preferred, otherKind(preferred)]) {
        const item = take(kind);
        if (item) {
          nextSlots.set(index, { item, kind });
          rhythm = afterCard(rhythm, kind);
          if (kind === 'topic' && trendingInput !== undefined) {
            const strips = new Map(trending);
            strips.set(index, trendingStrip(trendingInput, strips, item.entityId));
            trending = strips;
          }
          break;
        }
      }
    }

    if (batch.some(index => nextSlots.has(index))) {
      const nextMixed = new Set(mixedRows);
      for (const index of batch) nextMixed.add(index);
      mixedRows = nextMixed;
    }
    slots = nextSlots;
    consumed = nextConsumed;
  }

  const composed: ExploreRowLedger =
    slots === current.slots && decidedThrough === current.decidedThrough
      ? current
      : {
          key: current.key,
          decidedThrough,
          ...rhythm,
          slots,
          mixedRows,
          consumed,
          rowIds: feedIds.slice(0, decidedThrough + 1),
          trending,
        };
  // Rows that may still change (disabled) leave the ledger as it was, so a card hidden while they
  // differ comes back when they match again.
  const ledger = enabled ? composed : previous;

  const rows: ExploreRow[] = [];
  feed.forEach((item, index) => {
    rows.push({ kind: 'item', item, index, mixed: composed.mixedRows.has(index) });
    // The gap after the last loaded row waits for the next row (only a shortened feed has one here),
    // and a gap another card took after it was decided shows that card alone.
    const slot = index < feed.length - 1 && !(closedGaps?.(index) ?? false) ? composed.slots.get(index) : undefined;
    if (!slot) return;
    const strip = composed.trending?.get(index);
    if (strip) rows.push({ kind: 'trending', topics: strip.topics, afterIndex: index });
    rows.push({ kind: 'text', item: slot.item, textKind: slot.kind, afterIndex: index });
  });

  const remainingIn = (stream: readonly ExploreFeedItem[]) =>
    stream.filter(item => isUsable(item, composed.consumed, known, isSeen)).length;

  return {
    rows,
    ledger,
    remaining: { claims: remainingIn(inserts.claims), topics: remainingIn(inserts.topics) },
  };
}

/**
 * The strip above a topic card: the next chips of the trending list after the strips decided before
 * it, without that card's own topic, as many as the strip shows. The first pass reads the list in
 * trending order; each later pass reads it in its own seeded order, so the strips after a wrap mix
 * the topics afresh instead of repeating the first ones shifted by a chip. Never the same chips as an
 * earlier strip: a start that would repeat one moves on a topic. Null when too few are left to fill
 * its two rows, or every start repeats a strip.
 */
function trendingStrip(
  topics: readonly ExploreTrendingTopic[] | null,
  earlier: ReadonlyMap<number, ExploreTrendingStrip | null>,
  cardTopicId: string
): ExploreTrendingStrip | null {
  const list = topics ?? [];
  const card = normId(cardTopicId);
  let cursor = 0;
  let latest = -1;
  const seen = new Set<string>();
  for (const [index, strip] of earlier) {
    if (!strip) continue;
    seen.add(chipsKey(strip.topics));
    if (index > latest) {
      latest = index;
      cursor = strip.end;
    }
  }
  const passes = new Map<number, readonly ExploreTrendingTopic[]>();
  const at = (position: number) => {
    const pass = Math.floor(position / list.length);
    let order = passes.get(pass);
    if (!order) {
      order = pass === 0 ? list : trendingPassOrder(list, pass);
      passes.set(pass, order);
    }
    return order[position % list.length]!;
  };
  for (let shift = 0; shift < list.length; shift += 1) {
    const start = cursor + shift;
    const chips: ExploreTrendingTopic[] = [];
    const ids = new Set([card]);
    let looked = 0;
    // Up to two passes: a strip that straddles a pass boundary skips the topics it already holds.
    while (chips.length < TRENDING_TOPICS_SHOWN && looked < list.length * 2) {
      const topic = at(start + looked);
      looked += 1;
      const id = normId(topic.id);
      if (ids.has(id)) continue;
      ids.add(id);
      chips.push(topic);
    }
    if (chips.length < TRENDING_TOPICS_MIN) return null;
    if (!seen.has(chipsKey(chips))) return { topics: chips, end: start + looked };
  }
  return null;
}

/** The trending list in a pass's own order after the first: seeded, so every compose agrees. */
const trendingPassOrder = (list: readonly ExploreTrendingTopic[], pass: number) =>
  list
    .map(topic => ({ topic, rank: seededUnit('trending', String(pass), normId(topic.id)) }))
    .sort((a, b) => a.rank - b.rank)
    .map(entry => entry.topic);

const chipsKey = (topics: readonly ExploreTrendingTopic[]) =>
  topics
    .map(topic => normId(topic.id))
    .sort()
    .join(',');

/** The debates in the order the reader sees them: what full screen steps through (contract item 1). */
export function exploreDebateOrder(rows: readonly ExploreRow[]): ExploreFeedItem[] {
  return rows.flatMap(row => (row.kind === 'item' && isExploreDebate(row.item) ? [row.item] : []));
}

/**
 * Ledgers by feed key, kept for the life of the page: the debate and inserts pages stay cached when
 * the reader leaves Explore or switches tab, so coming back composes the same rows only if the
 * decisions come back too. The ledger checks its rows itself, so it needs no clearing on an account
 * change. A few recent feeds are enough; the oldest goes first.
 */
const EXPLORE_ROW_LEDGER_LIMIT = 8;
const exploreRowLedgers = new Map<string, ExploreRowLedger>();

export function readExploreRowLedger(key: string): ExploreRowLedger | null {
  return exploreRowLedgers.get(key) ?? null;
}

export function writeExploreRowLedger(ledger: ExploreRowLedger): void {
  if (exploreRowLedgers.get(ledger.key) === ledger) return;
  exploreRowLedgers.delete(ledger.key);
  exploreRowLedgers.set(ledger.key, ledger);
  while (exploreRowLedgers.size > EXPLORE_ROW_LEDGER_LIMIT) {
    exploreRowLedgers.delete(exploreRowLedgers.keys().next().value!);
  }
}

/** For tests: every feed starts with no decisions. */
export function resetExploreRowLedgers(): void {
  exploreRowLedgers.clear();
}
