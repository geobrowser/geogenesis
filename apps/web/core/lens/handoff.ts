import { type FlagDraft, parseFlagDraft } from './draft';
import { HANDOFF_SESSION_KEY, type Handoff, isExtensionId, stashHandoffFragment, toHandoff } from './handoff-fragment';

export type { Handoff };

// The window's side of the Geo Lens handoff (./handoff-protocol.md). The draft arrives over
// chrome.runtime.sendMessage, never in the URL.

export const PROTOCOL_VERSION = 1;
/** How long the page waits for the extension to answer one message. */
export const REPLY_TIMEOUT_MS = 5_000;

/** The store build's id and the pinned dev build's, from NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS. */
export function allowedExtensionIds(
  raw: string | undefined = process.env.NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS
): string[] {
  return (raw ?? '')
    .split(',')
    .map(id => id.trim())
    .filter(isExtensionId);
}

export type HandoffStart =
  { kind: 'ok'; handoff: Handoff } | { kind: 'invalid'; reason: 'missing' | 'unknown-extension' };

/** The handoff for this tab: from the fragment if it is still there, otherwise from sessionStorage. */
export function takeHandoff(
  win: Pick<Window, 'location' | 'history' | 'sessionStorage'>,
  allowed: readonly string[] = allowedExtensionIds()
): HandoffStart {
  stashHandoffFragment(win);
  let handoff: Handoff | null = null;
  try {
    const stored: unknown = JSON.parse(win.sessionStorage.getItem(HANDOFF_SESSION_KEY) ?? 'null');
    if (stored && typeof stored === 'object') {
      const { nonce, extensionId } = stored as Record<string, unknown>;
      handoff = toHandoff(nonce, extensionId);
    }
  } catch {
    handoff = null;
  }

  if (!handoff) return { kind: 'invalid', reason: 'missing' };
  if (!allowed.includes(handoff.extensionId)) return { kind: 'invalid', reason: 'unknown-extension' };
  return { kind: 'ok', handoff };
}

/** The nonce whose write has started in this tab, so a reload still knows the flag may land. */
const ATTEMPT_SESSION_KEY = 'geo-lens-attempted';

export function markAttempted(win: Pick<Window, 'sessionStorage'>, nonce: string) {
  try {
    win.sessionStorage.setItem(ATTEMPT_SESSION_KEY, nonce);
  } catch {
    /* Storage is off: only this page load remembers the attempt. */
  }
}

export function wasAttempted(win: Pick<Window, 'sessionStorage'>, nonce: string): boolean {
  try {
    return win.sessionStorage.getItem(ATTEMPT_SESSION_KEY) === nonce;
  } catch {
    return false;
  }
}

/** Forgets the handoff and its attempt once the flag is published or cancelled. */
export function forgetHandoff(win: Pick<Window, 'sessionStorage'>) {
  try {
    win.sessionStorage.removeItem(HANDOFF_SESSION_KEY);
    win.sessionStorage.removeItem(ATTEMPT_SESSION_KEY);
  } catch {
    /* Nothing kept. */
  }
}

/** Why a delivered draft ended without a publish; the extension shows a fixed message for each. */
export type EndReason = 'claim-missing' | 'claim-wrong-space' | 'claim-unavailable' | 'malformed';

export type PageMessage =
  | { type: 'hello'; v: typeof PROTOCOL_VERSION; nonce: string }
  /** Sent on Publish, before any write: binds the draft to the signer's personal space. */
  | { type: 'account'; v: typeof PROTOCOL_VERSION; nonce: string; spaceId: string }
  | { type: 'published'; v: typeof PROTOCOL_VERSION; nonce: string; id: string; spaceId: string }
  /** `attempted`: a publish was sent from this window, so the extension checks before calling it cancelled. */
  | { type: 'cancelled'; v: typeof PROTOCOL_VERSION; nonce: string; attempted: boolean; reason?: EndReason }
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

export type Binding = 'bound' | 'wrong-account' | 'refused' | 'unreachable';

/** Binds the draft to the signer's personal space. Only `bound` allows a write. */
export async function bindAccount(channel: LensChannel, nonce: string, spaceId: string): Promise<Binding> {
  let reply: unknown;
  try {
    reply = await channel({ type: 'account', v: PROTOCOL_VERSION, nonce, spaceId });
  } catch {
    return 'unreachable';
  }
  if (!reply || typeof reply !== 'object') return 'refused';
  const { type, v, code } = reply as Record<string, unknown>;
  if (type === 'bound' && v === PROTOCOL_VERSION) return 'bound';
  return type === 'error' && code === 'wrong-account' ? 'wrong-account' : 'refused';
}

type Delivery = 'taken' | 'refused' | 'unreachable';

async function deliver(channel: LensChannel, message: PageMessage): Promise<Delivery> {
  try {
    const reply = await channel(message);
    const refused = !!reply && typeof reply === 'object' && (reply as { type?: unknown }).type === 'error';
    return refused ? 'refused' : 'taken';
  } catch {
    return 'unreachable';
  }
}

/**
 * Tells the extension how the window ended. True only if the extension took it; never throws,
 * because the extension also watches the window close.
 */
export async function report(channel: LensChannel, message: Exclude<PageMessage, { type: 'hello' }>): Promise<boolean> {
  return (await deliver(channel, message)) === 'taken';
}

/**
 * Reports a publish, trying again while the extension can't be reached; a refusal is final. If
 * none is taken, the extension learns the outcome by looking the flag up by id.
 */
export async function reportPublished(
  channel: LensChannel,
  message: Extract<PageMessage, { type: 'published' }>,
  { attempts = 3, delayMs = 500 }: { attempts?: number; delayMs?: number } = {}
): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const delivery = await deliver(channel, message);
    if (delivery !== 'unreachable') return delivery === 'taken';
    if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, delayMs * attempt));
  }
  return false;
}
