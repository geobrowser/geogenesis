// The handoff fragment (#n=<nonce>&x=<extension id>) on /lens/publish. Kept free of app imports:
// instrumentation-client runs it before Sentry and analytics start, so neither records the nonce.

export const HANDOFF_SESSION_KEY = 'geo-lens-handoff';

const NONCE = /^[A-Za-z0-9_-]{22,128}$/;
const EXTENSION_ID = /^[a-p]{32}$/;
const WINDOW_PATH = /^\/lens\/publish\/?$/;

export type Handoff = { nonce: string; extensionId: string };

export function toHandoff(nonce: unknown, extensionId: unknown): Handoff | null {
  if (typeof nonce !== 'string' || typeof extensionId !== 'string') return null;
  return NONCE.test(nonce) && EXTENSION_ID.test(extensionId) ? { nonce, extensionId } : null;
}

export const isExtensionId = (id: string) => EXTENSION_ID.test(id);

/** The nonce and extension id from a `#n=…&x=…` fragment, or null. */
export function parseHandoffFragment(hash: string): Handoff | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  return toHandoff(params.get('n'), params.get('x'));
}

type HandoffWindow = Pick<Window, 'location' | 'history' | 'sessionStorage'>;

/**
 * On the window path, moves a valid handoff into this tab's sessionStorage and removes the fragment
 * from the address. Without a fragment it does nothing, so a reload keeps the stored handoff.
 */
export function stashHandoffFragment(win: HandoffWindow) {
  if (!WINDOW_PATH.test(win.location.pathname) || !win.location.hash) return;
  const handoff = parseHandoffFragment(win.location.hash);
  win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);
  try {
    // A new fragment replaces any handoff this tab held, even when it is invalid.
    if (handoff) win.sessionStorage.setItem(HANDOFF_SESSION_KEY, JSON.stringify(handoff));
    else win.sessionStorage.removeItem(HANDOFF_SESSION_KEY);
  } catch {
    /* Without storage there is no handoff; the window says so. */
  }
}

// A fragment that carries a handoff nonce: `n=` as its first or a later parameter.
const HANDOFF_FRAGMENT = /#(?:[^#\s"']*&)?n=[^\s"']*/g;

/** Removes a handoff fragment from an address or any text that holds one. */
export const scrubHandoffFragment = (text: string): string => text.replace(HANDOFF_FRAGMENT, '');

type Breadcrumb = { message?: string; data?: Record<string, unknown> };

/** For Sentry's `beforeBreadcrumb`: no breadcrumb keeps a handoff nonce. */
export function scrubBreadcrumb<T extends Breadcrumb>(breadcrumb: T): T {
  const message = breadcrumb.message === undefined ? undefined : scrubHandoffFragment(breadcrumb.message);
  const data = breadcrumb.data
    ? Object.fromEntries(
        Object.entries(breadcrumb.data).map(([key, value]) => [
          key,
          typeof value === 'string' ? scrubHandoffFragment(value) : value,
        ])
      )
    : undefined;
  return {
    ...breadcrumb,
    ...(message === undefined ? {} : { message }),
    ...(data === undefined ? {} : { data }),
  };
}
