import { act, cleanup, renderHook } from '@testing-library/react';

import { DisconnectReason } from 'livekit-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from '../../api';
import type { LobbyWatchHeartbeat, LobbyWatchLease } from './lobby-watch-api';
import { useLobbyWatchSession } from './use-lobby-watch-session';

const api = vi.hoisted(() => ({
  startLobbyWatch: vi.fn(),
  sendLobbyWatchHeartbeat: vi.fn(),
  leaveLobbyWatch: vi.fn(),
}));
const voice = vi.hoisted(() => ({
  ownership: 'owned' as 'owned' | 'elsewhere',
  takeOver: vi.fn(async () => true),
  onYield: null as null | (() => void),
}));

vi.mock('./lobby-watch-api', () => api);
vi.mock('../../hooks', () => ({
  useGeoChatAuth: () => ({ accountKey: 'acct', getPrivyIdentityToken: async () => 'privy' }),
}));
vi.mock('../../use-current-geo-chat-user-id', () => ({ useCurrentGeoChatUserId: () => 'me' }));
vi.mock('../../voice-owner', () => ({
  useVoiceOwnership: ({ onYield }: { onYield: () => void }) => {
    voice.onYield = onYield;
    return { ownership: voice.ownership, heldBy: null, takeOver: voice.takeOver };
  },
}));

function lease(token = 't1'): LobbyWatchLease {
  return {
    watch_id: 'w1',
    debate_id: 'd1',
    token,
    url: 'wss://lk',
    room_name: 'geo-debate-d1',
    expires_at: '2026-10-30T12:01:00Z',
    lease_expires_at: '2026-10-30T12:01:00Z',
    heartbeat_interval_seconds: 20,
    watcher_count: 2,
  };
}
const beat = (overrides: Partial<LobbyWatchHeartbeat>): LobbyWatchHeartbeat => ({
  alive: true,
  reason: null,
  lease_expires_at: '2026-10-30T12:02:00Z',
  watcher_count: 3,
  ...overrides,
});

const SEAT = { kind: 'member' as const, connectionId: 'c1' };
const GUEST_SEAT = { kind: 'guest' as const, guestSecret: 's', admission: 3 };

async function beatOnce() {
  await act(async () => {
    vi.advanceTimersByTime(20_000);
  });
  await flush();
  await flush();
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useLobbyWatchSession', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    voice.ownership = 'owned';
    voice.takeOver.mockClear();
    voice.onYield = null;
    api.startLobbyWatch.mockReset().mockResolvedValue(lease());
    api.sendLobbyWatchHeartbeat.mockReset().mockResolvedValue(beat({}));
    api.leaveLobbyWatch.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('takes voice, starts on the lobby connection, heartbeats, and leaves on unmount', async () => {
    const onGone = vi.fn();
    const { result, unmount } = renderHook(() =>
      useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone })
    );
    await flush();
    expect(voice.takeOver).toHaveBeenCalled();
    expect(api.startLobbyWatch).toHaveBeenCalledWith('l1', 'd1', expect.objectContaining({ connectionId: 'c1' }));
    expect(result.current.state.status).toBe('watching');
    expect(result.current.watcherCount).toBe(2);

    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    await flush();
    expect(api.sendLobbyWatchHeartbeat).toHaveBeenCalledTimes(1);
    expect(result.current.watcherCount).toBe(3);

    unmount();
    expect(api.leaveLobbyWatch).toHaveBeenCalledWith('l1', 'd1', expect.anything(), true);
    expect(onGone).not.toHaveBeenCalled();
  });

  it('hangs up with the heartbeat’s reason', async () => {
    api.sendLobbyWatchHeartbeat.mockResolvedValue(beat({ alive: false, reason: 'debate_ended', watcher_count: null }));
    const onGone = vi.fn();
    renderHook(() => useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone }));
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    await flush();
    expect(onGone).toHaveBeenCalledWith('debate_ended', undefined);
  });

  it('starts again on a lapsed lease, without leaving in between', async () => {
    api.sendLobbyWatchHeartbeat.mockResolvedValueOnce(beat({ alive: false, reason: 'lapsed', watcher_count: null }));
    api.startLobbyWatch.mockResolvedValueOnce(lease('t1')).mockResolvedValueOnce(lease('t2'));
    const { result } = renderHook(() =>
      useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone: vi.fn() })
    );
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    await flush();
    await flush();
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(2);
    expect(api.leaveLobbyWatch).not.toHaveBeenCalled();
    expect(result.current.state.status === 'watching' && result.current.state.lease.token).toBe('t2');
  });

  it('gives the lease up on a second lapse in a row, so two tabs or devices can’t trade it forever', async () => {
    const lapsed = beat({ alive: false, reason: 'lapsed', watcher_count: null });
    api.sendLobbyWatchHeartbeat.mockResolvedValue(lapsed);
    const onGone = vi.fn();
    const { unmount } = renderHook(() => useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone }));
    await flush();
    await beatOnce();
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(2);
    await beatOnce();
    expect(onGone).toHaveBeenCalledWith('elsewhere', undefined);
    await beatOnce();
    await beatOnce();
    expect(api.sendLobbyWatchHeartbeat).toHaveBeenCalledTimes(2);
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(2);
    expect(onGone).toHaveBeenCalledTimes(1);
    expect(voice.takeOver).toHaveBeenCalledTimes(1);
    // The lease is the other holder's now.
    unmount();
    expect(api.leaveLobbyWatch).not.toHaveBeenCalled();
  });

  it('restarts again after a live heartbeat between lapses', async () => {
    const lapsed = beat({ alive: false, reason: 'lapsed', watcher_count: null });
    api.sendLobbyWatchHeartbeat
      .mockResolvedValueOnce(lapsed)
      .mockResolvedValueOnce(beat({}))
      .mockResolvedValueOnce(lapsed);
    const { result } = renderHook(() =>
      useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone: vi.fn() })
    );
    await flush();
    await beatOnce();
    await beatOnce();
    await beatOnce();
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(3);
    expect(result.current.state.status).toBe('watching');
  });

  it('stops renewing once another tab takes voice, even on a late lapse, and never takes it back', async () => {
    let answer!: (value: LobbyWatchHeartbeat) => void;
    api.sendLobbyWatchHeartbeat.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    const onGone = vi.fn();
    const { rerender, unmount } = renderHook(() =>
      useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone })
    );
    await flush();
    await beatOnce();
    voice.ownership = 'elsewhere';
    act(() => voice.onYield!());
    rerender();
    await act(async () => answer(beat({ alive: false, reason: 'lapsed', watcher_count: null })));
    await flush();
    await beatOnce();
    expect(onGone).toHaveBeenCalledExactlyOnceWith('elsewhere', undefined);
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(1);
    expect(api.sendLobbyWatchHeartbeat).toHaveBeenCalledTimes(1);
    expect(voice.takeOver).toHaveBeenCalledTimes(1);
    unmount();
    expect(api.leaveLobbyWatch).not.toHaveBeenCalled();
  });

  it('treats a debate that is over as ended, and ends on any other refusal with its message', async () => {
    api.startLobbyWatch.mockRejectedValueOnce(new GeoChatRequestError('x', 'lobby_debate_not_live', 409));
    const onGone = vi.fn();
    renderHook(() => useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone }));
    await flush();
    expect(onGone).toHaveBeenCalledWith('debate_ended', undefined);

    api.startLobbyWatch.mockRejectedValueOnce(new GeoChatRequestError('x', 'watch_full', 409));
    renderHook(() => useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd2', seat: SEAT, onGone }));
    await flush();
    expect(onGone).toHaveBeenLastCalledWith('failed', expect.any(String));
    await beatOnce();
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(2);
    expect(api.sendLobbyWatchHeartbeat).not.toHaveBeenCalled();
  });

  it('ends as elsewhere when another tab connects as the same watcher, without taking it back', async () => {
    const onGone = vi.fn();
    const { result, unmount } = renderHook(() =>
      useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone })
    );
    await flush();
    act(() => result.current.onRoomDisconnected(DisconnectReason.DUPLICATE_IDENTITY));
    expect(onGone).toHaveBeenCalledExactlyOnceWith('elsewhere', undefined);
    await beatOnce();
    expect(api.sendLobbyWatchHeartbeat).not.toHaveBeenCalled();
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(1);
    expect(voice.takeOver).toHaveBeenCalledTimes(1);
    unmount();
    expect(api.leaveLobbyWatch).not.toHaveBeenCalled();
  });

  it('ignores a heartbeat that answers after the viewer moved on to another debate', async () => {
    let answer!: (value: LobbyWatchHeartbeat) => void;
    api.sendLobbyWatchHeartbeat.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    const onGone = vi.fn();
    const { rerender } = renderHook(
      (debateId: string) => useLobbyWatchSession({ lobbyId: 'l1', debateId, seat: SEAT, onGone }),
      {
        initialProps: 'd1',
      }
    );
    await flush();
    await beatOnce();
    rerender('d2');
    await flush();
    await act(async () => answer(beat({ alive: false, reason: 'moved', watcher_count: null })));
    await flush();
    expect(onGone).not.toHaveBeenCalled();
    expect(api.startLobbyWatch).toHaveBeenLastCalledWith('l1', 'd2', expect.anything());
  });

  it('a late heartbeat from a stopped watch can’t stop the next one', async () => {
    let answer!: (value: LobbyWatchHeartbeat) => void;
    api.sendLobbyWatchHeartbeat.mockImplementationOnce(() => new Promise(resolve => (answer = resolve)));
    const onGone = vi.fn();
    const first = renderHook(() => useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone }));
    await flush();
    await beatOnce();
    first.unmount();
    await act(async () => answer(beat({ alive: false, reason: 'debate_ended', watcher_count: null })));
    await flush();
    expect(onGone).not.toHaveBeenCalled();
  });

  it('asks a heartbeat why the room went away, and reconnects while the lease lives', async () => {
    const { result } = renderHook(() =>
      useLobbyWatchSession({ lobbyId: 'l1', debateId: 'd1', seat: SEAT, onGone: vi.fn() })
    );
    await flush();
    act(() => result.current.onRoomDisconnected(DisconnectReason.SERVER_SHUTDOWN));
    await flush();
    await flush();
    expect(api.startLobbyWatch).toHaveBeenCalledTimes(2);
  });

  it('watches as a guest on the guest session, with no voice to take', async () => {
    renderHook(() =>
      useLobbyWatchSession({
        lobbyId: 'l1',
        debateId: 'd1',
        seat: GUEST_SEAT,
        onGone: vi.fn(),
      })
    );
    await flush();
    expect(voice.takeOver).not.toHaveBeenCalled();
    expect(api.startLobbyWatch).toHaveBeenCalledWith('l1', 'd1', { kind: 'guest', guestSecret: 's', admission: 3 });
  });
});
