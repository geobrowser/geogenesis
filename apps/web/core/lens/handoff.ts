import { type FlagDraft, parseFlagDraft } from './draft';

/**
 * The window's side of the Geo Lens handoff (protocol in ./handoff-protocol.md). The extension opens
 * `/lens/publish#n=<nonce>&x=<extension id>`; the page asks the extension for the draft over
 * `chrome.runtime.sendMessage` and reports back how it ended. The draft never travels in the URL.
 */

export const PROTOCOL_VERSION = 1;
/** How long the page waits for the extension to answer one message. */
export const REPLY_TIMEOUT_MS = 5_000;

const NONCE = /^[A-Za-z0-9_-]{22,128}$/;
const EXTENSION_ID = /^[a-p]{32}$/;
const SESSION_KEY = 'geo-lens-handoff';

export type Handoff = { nonce: string; extensionId: string };

/** The store build's id and the pinned dev build's, from NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS. */
export function allowedExtensionIds(
  raw: string | undefined = process.env.NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS
): string[] {
  return (raw ?? '')
    .split(',')
    .map(id => id.trim())
    .filter(id => EXTENSION_ID.test(id));
}

function toHandoff(nonce: unknown, extensionId: unknown): Handoff | null {
  if (typeof nonce !== 'string' || typeof extensionId !== 'string') return null;
  return NONCE.test(nonce) && EXTENSION_ID.test(extensionId) ? { nonce, extensionId } : null;
}

/** The nonce and extension id from a `#n=…&x=…` fragment, or null. */
export function parseHandoffFragment(hash: string): Handoff | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  return toHandoff(params.get('n'), params.get('x'));
}

export type HandoffStart =
  { kind: 'ok'; handoff: Handoff } | { kind: 'invalid'; reason: 'missing' | 'unknown-extension' };

/**
 * Takes the handoff from the fragment, then removes the fragment from the address bar. The nonce
 * (never the draft) is kept in this tab's sessionStorage, so a sign-in that redirects comes back to it.
 */
export function takeHandoff(
  win: Pick<Window, 'location' | 'history' | 'sessionStorage'>,
  allowed: readonly string[] = allowedExtensionIds()
): HandoffStart {
  const fromHash = parseHandoffFragment(win.location.hash);
  if (win.location.hash) win.history.replaceState(win.history.state, '', win.location.pathname + win.location.search);

  let handoff = fromHash;
  if (handoff) {
    try {
      win.sessionStorage.setItem(SESSION_KEY, JSON.stringify(handoff));
    } catch {
      /* Without storage a redirect loses the handoff; the window says so then. */
    }
  } else {
    try {
      const stored: unknown = JSON.parse(win.sessionStorage.getItem(SESSION_KEY) ?? 'null');
      if (stored && typeof stored === 'object') {
        const { nonce, extensionId } = stored as Record<string, unknown>;
        handoff = toHandoff(nonce, extensionId);
      }
    } catch {
      handoff = null;
    }
  }

  if (!handoff) return { kind: 'invalid', reason: 'missing' };
  if (!allowed.includes(handoff.extensionId)) return { kind: 'invalid', reason: 'unknown-extension' };
  return { kind: 'ok', handoff };
}

/** Forgets the handoff once the flag is published or cancelled. */
export function forgetHandoff(win: Pick<Window, 'sessionStorage'>) {
  try {
    win.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* Nothing kept. */
  }
}

export type PageMessage =
  | { type: 'hello'; v: typeof PROTOCOL_VERSION; nonce: string }
  | { type: 'published'; v: typeof PROTOCOL_VERSION; nonce: string; id: string; spaceId: string }
  | { type: 'cancelled'; v: typeof PROTOCOL_VERSION; nonce: string }
  | { type: 'failed'; v: typeof PROTOCOL_VERSION; nonce: string; reason: string };

/** Sends one message to the extension and resolves with its reply. */
export type LensChannel = (message: PageMessage) => Promise<unknown>;

type ChromeRuntime = {
  sendMessage: (extensionId: string, message: unknown, callback: (response: unknown) => void) => void;
  lastError?: { message?: string };
};

export class ExtensionUnreachableError extends Error {
  constructor(reason: string) {
    super(`Geo Lens didn't answer: ${reason}`);
    this.name = 'ExtensionUnreachableError';
  }
}

/** `chrome.runtime`, present only in Chrome when an extension lists this origin as externally connectable. */
function chromeRuntime(): ChromeRuntime | null {
  const runtime = (globalThis as { chrome?: { runtime?: Partial<ChromeRuntime> } }).chrome?.runtime;
  return runtime && typeof runtime.sendMessage === 'function' ? (runtime as ChromeRuntime) : null;
}

export function chromeChannel(extensionId: string, timeoutMs = REPLY_TIMEOUT_MS): LensChannel {
  return message =>
    new Promise((resolve, reject) => {
      const runtime = chromeRuntime();
      if (!runtime) {
        reject(new ExtensionUnreachableError('no extension messaging in this browser'));
        return;
      }
      const timer = setTimeout(() => reject(new ExtensionUnreachableError('timed out')), timeoutMs);
      try {
        runtime.sendMessage(extensionId, message, response => {
          clearTimeout(timer);
          const error = runtime.lastError;
          if (error) reject(new ExtensionUnreachableError(error.message ?? 'no receiver'));
          else resolve(response);
        });
      } catch (error) {
        clearTimeout(timer);
        reject(new ExtensionUnreachableError(error instanceof Error ? error.message : 'send failed'));
      }
    });
}

export type DraftReply =
  | { kind: 'draft'; draft: FlagDraft }
  /** The extension refused: expired, used up, wrong tab, or unknown nonce. */
  | { kind: 'refused'; code: string }
  /** The reply wasn't a valid draft. */
  | { kind: 'malformed' };

/** Asks for the draft bound to this nonce. Rejects with {@link ExtensionUnreachableError}. */
export async function requestDraft(channel: LensChannel, nonce: string): Promise<DraftReply> {
  const reply = await channel({ type: 'hello', v: PROTOCOL_VERSION, nonce });
  if (!reply || typeof reply !== 'object') return { kind: 'malformed' };
  const { type, v, code, draft } = reply as Record<string, unknown>;
  if (type === 'error') return { kind: 'refused', code: typeof code === 'string' ? code.slice(0, 64) : 'unknown' };
  if (type !== 'draft' || v !== PROTOCOL_VERSION) return { kind: 'malformed' };
  const parsed = parseFlagDraft(draft);
  return parsed ? { kind: 'draft', draft: parsed } : { kind: 'malformed' };
}

/** Tells the extension how the window ended. Never throws: the extension also watches the window close. */
export async function report(channel: LensChannel, message: Exclude<PageMessage, { type: 'hello' }>): Promise<boolean> {
  try {
    await channel(message);
    return true;
  } catch {
    return false;
  }
}
