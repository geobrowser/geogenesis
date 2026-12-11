import type { ExploreFeedQueryInput } from '~/core/explore/explore-feed-query';
import { ID } from '~/core/id';

/**
 * GEO-3973. Full screen opened from Explore steps through the debates Explore showed, in the order
 * it showed them. The click records that order here (sessionStorage, this tab only) and names the
 * record in the full-screen URL as `?fq=<nonce>`. A URL without it, or naming a record this tab
 * does not have (a link pasted elsewhere, a new tab), opens the single debate as before.
 *
 * Only the ids and what it takes to ask the feed for its next page are kept: never a query key or
 * the seen-hiding state, which full screen reads live when it pages on.
 */
export const FULLSCREEN_QUEUE_PARAM = 'fq';

/** The Explore debate card's full-screen control, which focus returns to when full screen closes. */
export const FULLSCREEN_OPEN_LABEL = 'Watch this debate full screen';

const STORAGE_KEY = 'geo:fs-queue';
/** A few recent opens, so Back and Forward between them still find theirs. */
export const FULLSCREEN_QUEUE_LIMIT = 3;

export type FullscreenQueueEntry = {
  debateId: string;
  spaceId: string;
  /** Where Close lands with this debate on screen, when not back where full screen opened. */
  closeHref?: string;
};

/** How full screen asks for more once the recorded debates run out. */
export type FullscreenQueueFeed = {
  input: ExploreFeedQueryInput;
  /** The account the feed was read as. Another account's next page is not this feed's. */
  viewerAddress: string | null;
  sendIdentityToken: boolean;
  /** The next page's cursor, or null when the feed had no more. */
  nextPageParam: string | null;
};

/**
 * Where full screen was opened: Explore's feed, or a claim page's lead debate. The claim page records
 * its own debates, and Close goes back to it, as the prototype's viewer opened from its debate page
 * does. Explore brings its card back into view only for its own records.
 */
export type FullscreenQueueSource = 'explore' | 'claim';

const SOURCES: readonly unknown[] = ['explore', 'claim'] satisfies FullscreenQueueSource[];

export type FullscreenQueueRecord = {
  nonce: string;
  createdAt: number;
  source: FullscreenQueueSource;
  /** Where Close goes when Back would not land there (the full screen was reloaded in a new tab). */
  returnHref: string;
  feed: FullscreenQueueFeed | null;
  entries: FullscreenQueueEntry[];
  /** The debate on screen when full screen was left, for Explore to bring its card into view. */
  lastDebateId: string | null;
  /** When `lastDebateId` was written. An old one is not a return from this visit. */
  leftAt: number | null;
};

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function isEntry(value: unknown): value is FullscreenQueueEntry {
  const entry = value as FullscreenQueueEntry | null;
  return (
    typeof entry?.debateId === 'string' &&
    typeof entry.spaceId === 'string' &&
    (entry.closeHref === undefined || typeof entry.closeHref === 'string')
  );
}

function isRecord(value: unknown): value is FullscreenQueueRecord {
  const record = value as FullscreenQueueRecord | null;
  return (
    typeof record?.nonce === 'string' &&
    typeof record.createdAt === 'number' &&
    SOURCES.includes(record.source) &&
    typeof record.returnHref === 'string' &&
    (record.lastDebateId === null || typeof record.lastDebateId === 'string') &&
    (record.leftAt === null || typeof record.leftAt === 'number') &&
    Array.isArray(record.entries) &&
    record.entries.every(isEntry)
  );
}

function readAll(): FullscreenQueueRecord[] {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isRecord) : [];
  } catch {
    return [];
  }
}

/** False when storage refused it (quota, blocked): the caller then opens full screen as a plain link. */
function writeAll(records: FullscreenQueueRecord[]): boolean {
  const store = storage();
  if (!store) return false;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(records.slice(-FULLSCREEN_QUEUE_LIMIT)));
    return true;
  } catch {
    return false;
  }
}

function newNonce(): string {
  try {
    return crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  } catch {
    return Math.random().toString(36).slice(2, 14);
  }
}

/** Records a queue and returns its nonce, or null when it could not be stored. */
export function writeFullscreenQueue(
  record: Omit<FullscreenQueueRecord, 'nonce' | 'createdAt' | 'lastDebateId' | 'leftAt'>,
  now: number = Date.now()
): string | null {
  const nonce = newNonce();
  // Explore can show a debate twice (two pages, two spaces); full screen plays each once, where it came first.
  const entries = appendQueueEntries([], record.entries);
  const next: FullscreenQueueRecord = { ...record, entries, nonce, createdAt: now, lastDebateId: null, leftAt: null };
  return writeAll([...readAll(), next]) ? nonce : null;
}

export function readFullscreenQueue(nonce: string | null | undefined): FullscreenQueueRecord | null {
  if (!nonce) return null;
  return readAll().find(record => record.nonce === nonce) ?? null;
}

/** Changes one record in place. A record that is gone stays gone. */
export function updateFullscreenQueue(
  nonce: string,
  update: (record: FullscreenQueueRecord) => FullscreenQueueRecord
): FullscreenQueueRecord | null {
  const records = readAll();
  const index = records.findIndex(record => record.nonce === nonce);
  if (index < 0) return null;
  const next = update(records[index]!);
  records[index] = next;
  writeAll(records);
  return next;
}

/** Full screen notes the debate on screen as it changes; Explore reads it back on return. */
export function noteFullscreenDebate(nonce: string, debateId: string, now: number = Date.now()): void {
  updateFullscreenQueue(nonce, record => ({ ...record, lastDebateId: debateId, leftAt: now }));
}

/** Full screen was left: the debate last noted there counts as left now. */
export function noteFullscreenLeft(nonce: string, now: number = Date.now()): void {
  updateFullscreenQueue(nonce, record => (record.lastDebateId == null ? record : { ...record, leftAt: now }));
}

/** How long after leaving full screen a mount of Explore still counts as coming back from it. */
export const FULLSCREEN_RETURN_MAX_AGE_MS = 10 * 60_000;

/**
 * The debate on screen when full screen (opened from `source`) was last left, if that was in the
 * last few minutes. Cleared as it is read, so Explore brings the card into view once.
 */
export function takeFullscreenReturn(source: FullscreenQueueSource, now: number = Date.now()): string | null {
  const records = readAll();
  let latest = -1;
  records.forEach((record, index) => {
    if (record.source !== source || record.lastDebateId == null || record.leftAt == null) return;
    if (latest < 0 || record.leftAt >= records[latest]!.leftAt!) latest = index;
  });
  if (latest < 0) return null;
  const record = records[latest]!;
  records[latest] = { ...record, lastDebateId: null, leftAt: null };
  writeAll(records);
  return now - record.leftAt! <= FULLSCREEN_RETURN_MAX_AGE_MS ? record.lastDebateId : null;
}

/** `href` with the queue named, for the full-screen navigation. */
export function withFullscreenQueue(href: string, nonce: string): string {
  const [path, query = ''] = href.split('?');
  const params = new URLSearchParams(query);
  params.set(FULLSCREEN_QUEUE_PARAM, nonce);
  return `${path}?${params.toString()}`;
}

/** The queue's entries from the debate `debateId` on: full screen starts on the debate clicked. */
export function queueFrom(entries: readonly FullscreenQueueEntry[], debateId: string): FullscreenQueueEntry[] | null {
  const index = entries.findIndex(entry => ID.equals(entry.debateId, debateId));
  return index < 0 ? null : entries.slice(index);
}

/**
 * The entries to record for a click on the card of `debateId` in `spaceId`: that copy leads. Explore
 * can show a debate twice (a repeat on a later page, or in another space), and an earlier copy of a
 * debate still ahead is dropped, so the queue (which keeps each debate where it first comes) starts
 * where the reader clicked and walks on in the order they saw. Null when the feed does not show it.
 */
export function queueEntriesForClick(
  entries: readonly FullscreenQueueEntry[],
  debateId: string,
  spaceId: string
): FullscreenQueueEntry[] | null {
  const start = entries.findIndex(entry => ID.equals(entry.debateId, debateId) && ID.equals(entry.spaceId, spaceId));
  if (start < 0) return null;
  const ahead = new Set(entries.slice(start).map(entry => ID.uuidToHex(entry.debateId)));
  return [
    ...entries.slice(0, start).filter(entry => !ahead.has(ID.uuidToHex(entry.debateId))),
    ...entries.slice(start),
  ];
}

/** Ids not already queued, in order: a later page can repeat a debate an earlier one had. */
export function appendQueueEntries(
  entries: readonly FullscreenQueueEntry[],
  more: readonly FullscreenQueueEntry[]
): FullscreenQueueEntry[] {
  const known = new Set(entries.map(entry => ID.uuidToHex(entry.debateId)));
  const added: FullscreenQueueEntry[] = [];
  for (const entry of more) {
    const key = ID.uuidToHex(entry.debateId);
    if (known.has(key)) continue;
    known.add(key);
    added.push(entry);
  }
  return added.length === 0 ? [...entries] : [...entries, ...added];
}

/**
 * Our part of `history.state` on the full-screen entry: set when it was pushed from Explore, so
 * Close is a browser Back there (Explore restores its own pages and scroll) and a plain navigation
 * anywhere else.
 */
export type FullscreenHistoryMarker = { geoFrom?: FullscreenQueueSource; geoFromQueue?: string };

/**
 * `history.state` without Next's own keys. Next's patched `replaceState` treats a state carrying
 * `__NA` as its own call and skips syncing `usePathname`, so a URL rewrite must pass only ours; Next
 * copies its keys back on.
 */
export function ownHistoryState(): Record<string, unknown> {
  const state = (typeof window === 'undefined' ? null : window.history.state) as Record<string, unknown> | null;
  if (!state || typeof state !== 'object') return {};
  const { __NA: _na, _N: _n, __PRIVATE_NEXTJS_INTERNALS_TREE: _tree, ...own } = state;
  return own;
}

export function readFullscreenHistoryMarker(): FullscreenHistoryMarker {
  return ownHistoryState() as FullscreenHistoryMarker;
}

/** Tags the current entry; no URL, so Next keeps its own state and does not re-sync the route. */
export function tagFullscreenHistoryEntry(marker: FullscreenHistoryMarker): void {
  try {
    window.history.replaceState({ ...window.history.state, ...marker }, '');
  } catch {
    /* Close then falls back to a plain navigation. */
  }
}
