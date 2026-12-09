import { ID } from '~/core/id';

/**
 * Paging for a Topic page's Sources and Timeline (GEO-3920). Pure helpers, so the adapter's ordering
 * rules can be tested without rendering it.
 *
 * Both sections load their first page exactly as before. "Show more" is the only thing that reads
 * further, and once a reader has used it the rows already on screen are held: a refetch can update
 * a row, but it can't put a new row above one the reader has already passed. New arrivals wait for
 * a reload or a topic change. The one exception is the viewer's own just-added rows, which go first
 * as they always have.
 */

/**
 * Marks the query keys of reads a reader paged into. `refetchPageLists` (after a template add)
 * invalidates every query that names the page's entity; for a paged read that would re-read every
 * page loaded so far, three times over, and can't add a row anyway — a later page is keyset, and
 * anything new belongs on page 1.
 */
export const PAGED_TAIL_QUERY_KEY_MARKER = 'paged-tail';

export function isPagedTailQueryKey(queryKey: readonly unknown[]): boolean {
  return queryKey.includes(PAGED_TAIL_QUERY_KEY_MARKER);
}

/**
 * Which topic, in which spaces, a section's paging state belongs to. State made for one key reads as
 * inactive under another, so the side panel (which swaps topics without remounting) never draws
 * topic B with topic A's pages, and nothing has to be reset in an effect.
 */
export function topicSectionKey(topicId: string, spaceIds: readonly string[]): string {
  return `${ID.uuidToHex(topicId)}|${spaceIds.map(id => ID.uuidToHex(id)).join(',')}`;
}

// ── Sources ─────────────────────────────────────────────────────────────────

/**
 * Sources order: the viewer's own sources pinned first (staged, then published), then the space's
 * newest first, then curated Stories, then the pages "Show more" loaded. A row listed twice keeps
 * its first place.
 *
 * Once the reader has paged, `held` is the list as it stood at that click (everything above the
 * pages). Those rows keep their order and take fresh data by id; a row that has since dropped out
 * keeps its last copy. A row a refetch brings in above the pages waits, except the viewer's own,
 * which still go first: the reader just added them, and the section's "+" shows a just-published
 * source at the top until the list holds it, so holding it back would make it vanish.
 */
export function orderSourceEntries<T>({
  viewer,
  base,
  tail,
  held,
  idOf,
}: {
  viewer: readonly T[];
  /** The first page, then Stories. */
  base: readonly T[];
  /** Rows from the pages "Show more" loaded, in page order. */
  tail: readonly T[];
  held: readonly T[] | null;
  idOf: (entry: T) => string;
}): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  const push = (entry: T) => {
    const id = ID.uuidToHex(idOf(entry));
    if (seen.has(id)) return;
    seen.add(id);
    out.push(entry);
  };

  if (!held) {
    for (const entry of viewer) push(entry);
    for (const entry of base) push(entry);
    for (const entry of tail) push(entry);
    return out;
  }

  const heldIds = new Set(held.map(entry => ID.uuidToHex(idOf(entry))));
  const current = new Map<string, T>();
  for (const entry of [...base, ...viewer]) current.set(ID.uuidToHex(idOf(entry)), entry);

  for (const entry of viewer) if (!heldIds.has(ID.uuidToHex(idOf(entry)))) push(entry);
  for (const entry of held) push(current.get(ID.uuidToHex(idOf(entry))) ?? entry);
  for (const entry of tail) push(entry);
  return out;
}

// ── Timeline ────────────────────────────────────────────────────────────────

/** The first read's size. Readers who never press "Show more" read exactly this. */
export const TIMELINE_FIRST_PAGE = 8;

/**
 * Past this, "Show more" adds this many rows a click instead of doubling. The Timeline read can't take
 * a cursor (its connection pages by offset), so each click re-reads every row so far: doubling keeps
 * the total read to about twice the final list (8 → 16 → 32 → 64 → 128, five clicks), and the step
 * stops growing where one read gets heavy (~19 KB a row, 128 rows ≈ 2.5 MB, ~2 s).
 */
export const TIMELINE_GROWTH_CEILING = 128;

/** How many rows the Timeline asks for after one more click. */
export function nextTimelineFirst(first: number): number {
  return first < TIMELINE_GROWTH_CEILING
    ? Math.min(first * 2, TIMELINE_GROWTH_CEILING)
    : first + TIMELINE_GROWTH_CEILING;
}

export type TimelineEntry<T> = {
  id: string;
  /** Null without a usable Event date: undated events sort after every dated one. */
  sortTs: number | null;
  item: T;
};

/** Newest first; undated last, keeping their order among themselves. */
export function sortTimelineEntries<T>(entries: readonly TimelineEntry<T>[]): TimelineEntry<T>[] {
  return [...entries].sort((a, b) => {
    if (a.sortTs === null || b.sortTs === null) return a.sortTs === null ? (b.sortTs === null ? 0 : 1) : -1;
    return b.sortTs - a.sortTs;
  });
}

/**
 * The space's events, which arrive newest first, with the viewer's own sorted in among them.
 *
 * A viewer event joins once it falls inside the loaded range (on or after the oldest loaded date), or
 * once nothing is left to load. An older one would otherwise sit between two rows that a later page
 * puts rows between, so it waits until paging reaches its date. Undated viewer events wait for the
 * end, where every undated event goes.
 */
export function mergeViewerTimeline<T>(
  spaceEntries: readonly TimelineEntry<T>[],
  viewerEntries: readonly TimelineEntry<T>[],
  hasMore: boolean
): TimelineEntry<T>[] {
  const seen = new Set(spaceEntries.map(entry => ID.uuidToHex(entry.id)));
  const dated = spaceEntries.filter(entry => entry.sortTs !== null).map(entry => entry.sortTs as number);
  const oldest = dated.length > 0 ? Math.min(...dated) : null;
  const joining = viewerEntries.filter(entry => {
    const id = ID.uuidToHex(entry.id);
    if (seen.has(id)) return false;
    seen.add(id);
    if (!hasMore) return true;
    return entry.sortTs !== null && oldest !== null && entry.sortTs >= oldest;
  });
  return sortTimelineEntries([...spaceEntries, ...joining]);
}

/**
 * After "Show more", what the Timeline draws from a fresh read.
 *
 * Rows already shown keep their order (with fresh data by id, else their last copy). A fresh row not
 * shown yet is added after them only when it's dated on or before the last dated shown row, which is
 * what a bigger read adds. One dated after it is a new event above the fold: it waits for a reload,
 * so nothing the reader has passed moves down. Undated rows go last.
 */
export function holdShownTimeline<T>(
  shown: readonly TimelineEntry<T>[],
  fresh: readonly TimelineEntry<T>[]
): TimelineEntry<T>[] {
  const freshById = new Map(fresh.map(entry => [ID.uuidToHex(entry.id), entry]));
  const shownIds = new Set(shown.map(entry => ID.uuidToHex(entry.id)));
  const shownDated = shown.filter(entry => entry.sortTs !== null).map(entry => entry.sortTs as number);
  const lastShownTs = shownDated.length > 0 ? Math.min(...shownDated) : null;

  const out = shown.map(entry => freshById.get(ID.uuidToHex(entry.id)) ?? entry);
  const added: TimelineEntry<T>[] = [];
  for (const entry of fresh) {
    if (shownIds.has(ID.uuidToHex(entry.id))) continue;
    if (entry.sortTs === null) {
      added.push(entry);
      continue;
    }
    if (lastShownTs === null || entry.sortTs <= lastShownTs) added.push(entry);
  }
  return [...out, ...sortTimelineEntries(added)];
}
