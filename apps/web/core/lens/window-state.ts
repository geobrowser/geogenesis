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

export type ReviewPhase =
  | { kind: 'idle' }
  /** Publish was pressed before the reader's personal space was ready; it runs when it is. */
  | { kind: 'waiting-for-space' }
  | { kind: 'publishing' }
  | { kind: 'failed'; message: string };

export type WindowState =
  | { kind: 'connecting' }
  | { kind: 'invalid'; reason: InvalidReason }
  | { kind: 'review'; draft: FlagDraft; phase: ReviewPhase }
  | { kind: 'published'; draft: FlagDraft; flag: PublishedFlag }
  | { kind: 'cancelled' };

export type WindowEvent =
  | { type: 'invalid'; reason: InvalidReason }
  | { type: 'draft'; draft: FlagDraft }
  | { type: 'publish-pressed'; spaceReady: boolean }
  | { type: 'space-ready' }
  | { type: 'publish-succeeded'; flag: PublishedFlag }
  | { type: 'publish-failed'; message: string }
  | { type: 'cancelled' };

export const initialWindowState: WindowState = { kind: 'connecting' };

export function reduceWindow(state: WindowState, event: WindowEvent): WindowState {
  switch (event.type) {
    case 'invalid':
      return state.kind === 'connecting' ? { kind: 'invalid', reason: event.reason } : state;
    case 'draft':
      return state.kind === 'connecting' ? { kind: 'review', draft: event.draft, phase: { kind: 'idle' } } : state;
    case 'publish-pressed':
      if (state.kind !== 'review' || (state.phase.kind !== 'idle' && state.phase.kind !== 'failed')) return state;
      return { ...state, phase: event.spaceReady ? { kind: 'publishing' } : { kind: 'waiting-for-space' } };
    case 'space-ready':
      return state.kind === 'review' && state.phase.kind === 'waiting-for-space'
        ? { ...state, phase: { kind: 'publishing' } }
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
      // A publish in flight can't be taken back, so cancel waits for it.
      if (state.kind === 'review' && state.phase.kind === 'publishing') return state;
      return state.kind === 'published' ? state : { kind: 'cancelled' };
  }
}
