import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it } from 'vitest';

import type { DebateLobbyPair, DebateLobbyPairPerson } from '../../api';
import {
  LobbyWatchProvider,
  type LobbyWatchSeat,
  useLobbyVoicePaused,
  useLobbyWatch,
  watchEndFor,
} from './lobby-watch-context';
import { WatchPairButton } from './watch-pair-button';

afterEach(cleanup);

function person(id: string): DebateLobbyPairPerson {
  return { user_id: id, profile_space_id: `space-${id}`, display_name: id, avatar_cid: null, in_lobby: true };
}

const watchable = (count = 0): DebateLobbyPair => ({
  people: [person('ana'), person('ben')],
  progress: { round: 1, rounds: 3, recording: true },
  watch: { debate_id: 'D-1', room_name: 'geo-debate-d-1', watcher_count: count },
});
const MEMBER_SEAT: LobbyWatchSeat = { kind: 'member', connectionId: 'c1' };

function Probe() {
  const { watchingDebateId, ended } = useLobbyWatch();
  const paused = useLobbyVoicePaused();
  return (
    <p data-testid="probe">
      {watchingDebateId ?? 'none'}|{ended ?? 'none'}|{paused ? 'paused' : 'live'}
    </p>
  );
}

function Room({
  pairs,
  seat = MEMBER_SEAT,
  enabled = true,
  viewerId = 'cy',
}: {
  pairs: DebateLobbyPair[];
  seat?: LobbyWatchSeat | null;
  enabled?: boolean;
  viewerId?: string | null;
}) {
  return (
    <Provider store={createStore()}>
      <LobbyWatchProvider enabled={enabled} lobbyId="l1" seat={seat} pairs={pairs}>
        {pairs.map((pair, index) => (
          <WatchPairButton key={index} pair={pair} viewerId={viewerId} />
        ))}
        <Probe />
      </LobbyWatchProvider>
    </Provider>
  );
}

describe('lobby watching', () => {
  it('offers Watch on a watchable pair, with its count, and pauses lobby voice while watching', () => {
    render(<Room pairs={[watchable(3)]} />);
    expect(screen.getByText('3 watching')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    expect(screen.getByTestId('probe')).toHaveTextContent('d1|none|paused');
    fireEvent.click(screen.getByRole('button', { name: 'Watching' }));
    expect(screen.getByTestId('probe')).toHaveTextContent('none|none|live');
  });

  it('offers nothing for a pair that can’t be watched, the viewer’s own, or with the flag off', () => {
    const { rerender } = render(<Room pairs={[{ ...watchable(), watch: null }]} />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<Room pairs={[watchable()]} viewerId="ANA" />);
    expect(screen.queryByRole('button')).toBeNull();
    rerender(<Room pairs={[watchable()]} enabled={false} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('holds Watch until there is a seat to watch from', () => {
    render(<Room pairs={[watchable()]} seat={null} />);
    expect(screen.getByRole('button', { name: 'Watch' })).toBeDisabled();
  });

  it('stops with a notice once the debate is no longer watchable, and gives voice back', () => {
    const { rerender } = render(<Room pairs={[watchable()]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    act(() => rerender(<Room pairs={[{ ...watchable(), watch: null }]} />));
    expect(screen.getByTestId('probe')).toHaveTextContent('none|debate_ended|live');
  });

  it('stops quietly when the seat goes', () => {
    const { rerender } = render(<Room pairs={[watchable()]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
    act(() => rerender(<Room pairs={[watchable()]} seat={null} />));
    expect(screen.getByTestId('probe')).toHaveTextContent('none|none|live');
  });

  it('reads heartbeat reasons as notices, or hangs up quietly', () => {
    expect(watchEndFor('debate_ended')).toBe('debate_ended');
    expect(watchEndFor('banned')).toBe('banned');
    expect(watchEndFor('moved')).toBeNull();
    expect(watchEndFor('left_lobby')).toBeNull();
  });
});
