import type { LobbyWatchEnd } from './lobby-watch-context';

export const LOBBY_WATCH_COPY = {
  live: 'Watching live',
  back: 'Back to lobby',
  dismiss: 'OK',
  failed: 'Could not open the debate.',
  voicePaused: 'Lobby voice is off while you watch.',
} as const;

export const LOBBY_WATCH_END_COPY: Record<LobbyWatchEnd, string> = {
  debate_ended: 'The debate you were watching has ended.',
  unavailable: 'The debate is no longer available to watch.',
  disabled: 'Watching debates isn’t available right now.',
  removed: 'You can’t watch this debate any more.',
  banned: 'You can’t watch this debate any more.',
  lobby_ended: 'The lobby has ended.',
  elsewhere: 'You’re watching or using voice in another tab. Press Watch to watch here.',
  failed: 'Lost the debate. Press Watch to try again.',
};

export function watchingLabel(count: number) {
  return `${count} watching`;
}
