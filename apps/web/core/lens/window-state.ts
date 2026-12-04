import type { FlagDraft } from './draft';
import type { PublishedFlag } from './publish-flag';

/** Why the window can't show a draft. */
export type InvalidReason =
  /** No handoff in the address or this tab. */
  | 'missing'
  /** The link names an extension Geo web doesn't talk to. */
  | 'unknown-extension'
  /** No extension answered: not Chrome, not installed, or it timed out. */
  | 'unreachable'
  /** The extension refused: expired, used up, or another tab. */
  | 'refused'
  /** The extension's reply wasn't a valid draft. */
  | 'malformed'
  /** The draft's claim isn't in the graph, isn't in the space the draft names, or couldn't be checked. */
  | 'claim-missing'
  | 'claim-wrong-space'
  | 'claim-unavailable';

/** The account the reader pressed Publish with: only it may write. */
export type Signer = { signer: string; spaceId: string };

export type ReviewPhase =
  | { kind: 'idle' }
  /** Publish was pressed before the reader's personal space was ready; it binds when it is. */
  | { kind: 'waiting-for-space'; signer: string }
  /** Asking the extension to bind the draft to this account; nothing is written until it does. */
  | ({ kind: 'binding' } & Signer)
  | ({ kind: 'publishing' } & Signer)
  | { kind: 'failed'; message: string };

export type WindowState =
  | { kind: 'connecting' }
  | { kind: 'invalid'; reason: InvalidReason }
  | { kind: 'review'; draft: FlagDraft; phase: ReviewPhase }
  | { kind: 'published'; draft: FlagDraft; flag: PublishedFlag }
  /** `attempted`: a write was sent from this window, so it may still have landed. */
  | { kind: 'cancelled'; attempted: boolean };

export type WindowEvent =
  | { type: 'invalid'; reason: InvalidReason }
  | { type: 'draft'; draft: FlagDraft }
  | { type: 'publish-pressed'; signer: string; spaceId: string | null }
  | { type: 'space-ready'; spaceId: string }
  | ({ type: 'bound' } & Signer)
  | { type: 'bind-failed'; message: string }
  /** The signer or its space changed before the write: the press no longer counts. */
  | { type: 'signer-changed' }
  | { type: 'publish-succeeded'; flag: PublishedFlag }
  | { type: 'publish-failed'; message: string }
  | { type: 'cancelled'; attempted: boolean };

export const initialWindowState: WindowState = { kind: 'connecting' };

const inPhase = <K extends ReviewPhase['kind']>(state: WindowState, ...kinds: K[]) =>
  state.kind === 'review' && (kinds as string[]).includes(state.phase.kind);

export function reduceWindow(state: WindowState, event: WindowEvent): WindowState {
  switch (event.type) {
    case 'invalid':
      return state.kind === 'connecting' ? { kind: 'invalid', reason: event.reason } : state;
    case 'draft':
      return state.kind === 'connecting' ? { kind: 'review', draft: event.draft, phase: { kind: 'idle' } } : state;
    case 'publish-pressed':
      if (state.kind !== 'review' || !inPhase(state, 'idle', 'failed')) return state;
      return {
        ...state,
        phase: event.spaceId
          ? { kind: 'binding', signer: event.signer, spaceId: event.spaceId }
          : { kind: 'waiting-for-space', signer: event.signer },
      };
    case 'space-ready':
      return state.kind === 'review' && state.phase.kind === 'waiting-for-space'
        ? { ...state, phase: { kind: 'binding', signer: state.phase.signer, spaceId: event.spaceId } }
        : state;
    case 'bound':
      return state.kind === 'review' &&
        state.phase.kind === 'binding' &&
        state.phase.signer === event.signer &&
        state.phase.spaceId === event.spaceId
        ? { ...state, phase: { kind: 'publishing', signer: event.signer, spaceId: event.spaceId } }
        : state;
    case 'bind-failed':
      return state.kind === 'review' && state.phase.kind === 'binding'
        ? { ...state, phase: { kind: 'failed', message: event.message } }
        : state;
    case 'signer-changed':
      return state.kind === 'review' && inPhase(state, 'waiting-for-space', 'binding', 'publishing')
        ? { ...state, phase: { kind: 'idle' } }
        : state;
    case 'publish-succeeded':
      return state.kind === 'review' && state.phase.kind === 'publishing'
        ? { kind: 'published', draft: state.draft, flag: event.flag }
        : state;
    case 'publish-failed':
      return state.kind === 'review' && state.phase.kind === 'publishing'
        ? { ...state, phase: { kind: 'failed', message: event.message } }
        : state;
    case 'cancelled':
      // A write in flight can't be taken back, so cancel waits for it.
      if (state.kind === 'review' && state.phase.kind === 'publishing') return state;
      return state.kind === 'published' ? state : { kind: 'cancelled', attempted: event.attempted };
  }
}
