/**
 * How the claim page's "← Explorer" knows where the reader came from (GEO-3974).
 *
 * A link that opens the claim page from Explore (GEO-3963 C2) writes a marker on an unmodified
 * primary click — a middle or cmd click opens a tab and writes nothing — and puts the marker's
 * nonce in the href as `rt`. The page matches the nonce (not the href: the source may have rewritten
 * the URL since), tags its own history entry `geoFrom`, clears the marker and strips `rt`.
 *
 * "← Explorer" then goes `back()` when the entry it is on is tagged — the reader arrived from
 * Explore in this tab, so Back restores the feed where they left it — and otherwise opens the
 * marker's `returnHref`, or `/explore` when there is none.
 */

export const RETURN_NONCE_PARAM = 'rt';
export const RETURN_MARKER_KEY = 'geo:return';
const MARKER_TTL_MS = 10 * 60 * 1000;

export type ReturnSource = 'explore' | 'claim';

export type ReturnMarker = {
  nonce: string;
  source: ReturnSource;
  returnHref: string;
  entityId: string;
  expiresAt: number;
};

/** A click the browser handles itself (new tab, new window, download) writes no marker. */
export function isUnmodifiedPrimaryClick(event: {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
}): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented
  );
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readReturnMarker(now = Date.now()): ReturnMarker | null {
  try {
    const raw = storage()?.getItem(RETURN_MARKER_KEY);
    if (!raw) return null;
    const marker = JSON.parse(raw) as ReturnMarker;
    if (typeof marker?.nonce !== 'string' || typeof marker.returnHref !== 'string') return null;
    if (typeof marker.expiresAt !== 'number' || marker.expiresAt <= now) return null;
    return marker;
  } catch {
    return null;
  }
}

export function clearReturnMarker() {
  try {
    storage()?.removeItem(RETURN_MARKER_KEY);
  } catch {
    // Storage blocked: nothing was written either.
  }
}

/**
 * Called by the source link's click handler. Returns the nonce to put in the href as `rt`, or null
 * when the click is not one this tab navigates with (then the href carries no `rt`).
 */
export function writeReturnMarker(
  event: Parameters<typeof isUnmodifiedPrimaryClick>[0],
  marker: { source: ReturnSource; returnHref: string; entityId: string },
  now = Date.now()
): string | null {
  if (!isUnmodifiedPrimaryClick(event)) return null;
  const nonce = Math.random().toString(36).slice(2, 10);
  try {
    storage()?.setItem(
      RETURN_MARKER_KEY,
      JSON.stringify({ ...marker, nonce, expiresAt: now + MARKER_TTL_MS } satisfies ReturnMarker)
    );
  } catch {
    return null;
  }
  return nonce;
}

/**
 * Rewrites this history entry's URL (to drop `rt` / `t`) and sets its return tags in one write.
 *
 * The state handed over carries only this module's keys, never the router's own: Next's patched
 * `replaceState` copies its internals into a state that lacks them and syncs its URL from `href`,
 * whereas a state that already holds them is passed through and the router would keep the old URL.
 */
function replaceEntry(href: string, tags: HistoryReturn) {
  const state: Record<string, unknown> = {};
  if (tags.from) state.geoFrom = tags.from;
  if (tags.returnHref) state.geoReturnHref = tags.returnHref;
  window.history.replaceState(state, '', href);
}

/**
 * On arrival: when `nonce` matches the stored marker, tag this history entry with where the reader
 * came from and the marker's return href. Any other marker is stale — this route was not opened by
 * its click — and is cleared either way. `href` is the URL to leave in the address bar (without `rt`
 * and `t`); pass null when it is already clean. Returns the matched marker.
 */
export function tagReturnEntry(nonce: string | null, href: string | null, now = Date.now()): ReturnMarker | null {
  const marker = readReturnMarker(now);
  clearReturnMarker();
  const matched = nonce && marker && marker.nonce === nonce ? marker : null;
  try {
    if (matched) replaceEntry(href ?? window.location.href, { from: matched.source, returnHref: matched.returnHref });
    else if (href) replaceEntry(href, readHistoryReturn());
  } catch {
    return null;
  }
  return matched;
}

export type HistoryReturn = { from: ReturnSource | null; returnHref: string | null };

/** What this history entry was tagged with, if anything. */
export function readHistoryReturn(): HistoryReturn {
  if (typeof window === 'undefined') return { from: null, returnHref: null };
  const state = (window.history.state ?? {}) as { geoFrom?: unknown; geoReturnHref?: unknown };
  return {
    from: state.geoFrom === 'explore' || state.geoFrom === 'claim' ? state.geoFrom : null,
    returnHref: typeof state.geoReturnHref === 'string' ? state.geoReturnHref : null,
  };
}

export const EXPLORE_HREF = '/explore';

/**
 * "← Explorer": Back when this entry was opened from Explore in this tab (it restores the feed and
 * its scroll), else the tagged return href, else Explore itself.
 */
export function goBackToExplorer(router: { back: () => void; push: (href: string) => void }) {
  const { from, returnHref } = readHistoryReturn();
  if (from === 'explore') {
    router.back();
    return;
  }
  router.push(returnHref ?? EXPLORE_HREF);
}
