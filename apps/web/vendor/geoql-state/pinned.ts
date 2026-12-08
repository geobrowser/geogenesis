/**
 * Pinned requests: a screen's every request names a reading, so a request is a pure function of
 * `(reading, document, cursor)` and its answer may be served again without the node, by the app,
 * the browser or any cache between. `pageKey` names one; `documentHash` is the document's FNV-1a
 * 64-bit digest (deterministic, dependency-free; a written document is already canonical: keys
 * generated in order, one layout); `readingDigest` names a request over several Spaces (a scoped
 * search, a multi-Space document) by the canonical reading slice, every Space's id and version
 * in id order plus the schema hash when the document uses one, never one Space's version alone.
 * `RequestCache` keeps answers by key and dedupes identical requests in flight.
 */
import type { SourceVersion } from "./reader";

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK = (1n << 64n) - 1n;

/** FNV-1a over the UTF-8 bytes of `text`, sixteen hex digits. */
export function fnv64(text: string): string {
  let hash = FNV_OFFSET;
  const mix = (byte: number) => { hash ^= BigInt(byte); hash = (hash * FNV_PRIME) & MASK; };
  for (const char of text) {
    // UTF-8 by hand: the package pulls in no platform encoder.
    const point = char.codePointAt(0)!;
    if (point < 0x80) mix(point);
    else if (point < 0x800) { mix(0xc0 | (point >> 6)); mix(0x80 | (point & 0x3f)); }
    else if (point < 0x10000) { mix(0xe0 | (point >> 12)); mix(0x80 | ((point >> 6) & 0x3f)); mix(0x80 | (point & 0x3f)); }
    else { mix(0xf0 | (point >> 18)); mix(0x80 | ((point >> 12) & 0x3f)); mix(0x80 | ((point >> 6) & 0x3f)); mix(0x80 | (point & 0x3f)); }
  }
  return hash.toString(16).padStart(16, "0");
}

export function documentHash(document: string): string {
  return fnv64(document);
}

export type PinnedRequest = {
  readonly reading: string;
  /** The document, or for a listing or a search the verb and its arguments written canonically. */
  readonly document: string;
  readonly cursor?: string | null;
};

/** `reading/documentHash/cursor`: the key under which a pinned request's answer is kept. */
export function pageKey(request: PinnedRequest): string {
  return `${request.reading}/${documentHash(request.document)}/${request.cursor ?? ""}`;
}

export type ReadingSlice = {
  /** Every Space of the scope with the version read, from the answer's decoded pins or the scope's resolution. */
  readonly pins: readonly Pick<SourceVersion, "space" | "version">[];
  /** The hash of the schema the document uses, when it uses one. */
  readonly schemaHash?: string | null;
};

/**
 * The canonical reading slice digested: the pins sorted by Space id, each `space@version`,
 * then the schema hash; a reading over one Space digests to the same form as over many.
 */
export function readingDigest(slice: ReadingSlice): string {
  const pins = [...slice.pins].sort((a, b) => a.space < b.space ? -1 : a.space > b.space ? 1 : 0);
  if (pins.length === 0) throw new RangeError("A reading slice names at least one Space.");
  if (new Set(pins.map(pin => pin.space)).size !== pins.length) throw new RangeError("A reading slice names each Space once.");
  const text = pins.map(pin => `${pin.space}@${pin.version}`).join("\n") + (slice.schemaHash ? `\n#${slice.schemaHash}` : "");
  return fnv64(text);
}

/**
 * Answers by key, the newest `capacity` kept, and the requests in flight deduped: a second
 * `fetch` of a key while the first runs awaits the same promise; a failed load is not kept.
 */
export class RequestCache<T> {
  private readonly kept = new Map<string, T>();
  private readonly pending = new Map<string, Promise<T>>();
  readonly capacity: number;
  constructor(capacity = 256) {
    this.capacity = capacity;
  }

  get(key: string): T | undefined {
    const value = this.kept.get(key);
    if (value !== undefined) { this.kept.delete(key); this.kept.set(key, value); }
    return value;
  }

  set(key: string, value: T): void {
    this.kept.delete(key);
    this.kept.set(key, value);
    while (this.kept.size > this.capacity) this.kept.delete(this.kept.keys().next().value as string);
  }

  has(key: string): boolean {
    return this.kept.has(key);
  }

  inFlight(key: string): boolean {
    return this.pending.has(key);
  }

  get size(): number {
    return this.kept.size;
  }

  /** The kept answer, else the one in flight, else `load` run once and kept on success. */
  fetch(key: string, load: () => Promise<T>): Promise<T> {
    const kept = this.get(key);
    if (kept !== undefined) return Promise.resolve(kept);
    const pending = this.pending.get(key);
    if (pending) return pending;
    const run = load().then(
      value => { this.pending.delete(key); this.set(key, value); return value; },
      cause => { this.pending.delete(key); throw cause; },
    );
    this.pending.set(key, run);
    return run;
  }

  clear(): void {
    this.kept.clear();
  }
}
