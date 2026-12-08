import { renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from './api';
import {
  debateQueryKeys,
  useCreateDebateChallenge,
  useDebate,
  useDebateActivity,
  useDebateClaims,
  useDebateMedia,
  useDebateProfile,
  useDebateRematch,
  useDebateRematchClaims,
  useDebateSharePrompts,
  useDebateTranscript,
  useRematchLiveKitJoin,
  useRequestDebateMomentExport,
  useSaveDebateSchedule,
  useSpaceDebates,
} from './hooks';

type QueryOptions = { queryKey: readonly unknown[] };
type IntervalFn = (query: { state: { data: unknown } }) => number | false;
const mediaQuery = (status: string | null) => ({
  state: { data: { artifacts: [], ...(status === null ? {} : { moment_export: { status } }) } },
});

const mocks = vi.hoisted(() => ({
  authenticated: true,
  attention: true,
  visible: true,
  present: true,
  gatewayPaused: false,
  queryCache: { subscribe: vi.fn(() => vi.fn()) },
  queryClient: {
    getQueryCache: vi.fn(() => mocks.queryCache),
    invalidateQueries: vi.fn(),
    setQueryData: vi.fn(),
    getQueryData: vi.fn(),
    cancelQueries: vi.fn(async () => undefined),
  },
  debateScheduleSaved: vi.fn(),
  queryRefetch: vi.fn(),
  useMutation: vi.fn((options: unknown) => options),
  useQuery: vi.fn((options: unknown) => ({ options, refetch: mocks.queryRefetch })),
  useScope: vi.fn(),
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: true, authenticated: mocks.authenticated, user: { id: 'user-a' } }),
}));

vi.mock('@tanstack/react-query', async importOriginal => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQuery: mocks.useQuery,
  useMutation: mocks.useMutation,
  useQueryClient: () => mocks.queryClient,
}));

vi.mock('~/core/availability/schedule-analytics', () => ({ debateScheduleSaved: mocks.debateScheduleSaved }));

vi.mock('~/core/auth/identity-token', () => ({
  getCachedIdentityToken: vi.fn(),
  useIdentityTokenSync: vi.fn(),
}));

// geo-chat only indexes DAO spaces, and the debate hooks hold until they know the space is one.
// This file asserts which queries these hooks configure, and stubs `useQuery` to do it. The avatar
// enrichment rides `useQueries`, which the stub above leaves as the real implementation — so
// without this it reaches for a QueryClient no renderHook here provides. Its own behaviour is
// covered in `participant-avatars.test.ts`; what matters here is that it adds no `useQuery`.
vi.mock('./participant-avatars', () => ({
  useParticipantAvatars:
    () =>
    <T,>(participant: T) =>
      participant,
}));

vi.mock('./space-debate-support', () => ({
  useSpaceDebateSupport: () => 'indexed',
}));

vi.mock('./debate-gateway', () => ({
  useDebateGatewayScope: mocks.useScope,
  useDebateGatewaySnapshot: () => ({ status: mocks.gatewayPaused ? 'degraded' : 'ready', paused: mocks.gatewayPaused }),
}));

vi.mock('./debate-attention', () => ({
  useDebateAttention: () => mocks.attention,
  // GEO-2849 split these apart: polling is gated on *visibility*, while `debate_presence` — what
  // geo-chat turns into `is_online` — is now connection-backed and survives a hidden tab. These
  // tests are about polling cadence, so they drive the visibility signal.
  useDebateVisibility: () => mocks.visible,
  useDebatePresence: () => mocks.present,
}));

beforeEach(() => {
  mocks.authenticated = true;
  mocks.attention = true;
  mocks.visible = true;
  mocks.present = true;
  mocks.gatewayPaused = false;
  mocks.queryClient.invalidateQueries.mockClear();
  mocks.queryClient.getQueryCache.mockClear();
  mocks.queryCache.subscribe.mockClear();
  mocks.queryClient.setQueryData.mockClear();
  mocks.queryRefetch.mockClear();
  mocks.useMutation.mockClear();
  mocks.useQuery.mockClear();
  mocks.useScope.mockClear();
});

describe('debate query network ownership', () => {
  // The gateway owns freshness; a poll is an exception each query has to earn. Profile eligibility
  // and account activity are the two that have, and each is pinned by its own case below.
  it('disables polling and generic browser refetches for every debate query', () => {
    renderHook(() => {
      useDebateClaims('space-1', ['claim-1'], true);
      useSpaceDebates('space-1', true);
      useDebate('debate-1', true);
      useDebateRematchClaims('rematch-1', ['claim-1']);
      useDebateSharePrompts();
      useDebateMedia('debate-1', true);
      useDebateTranscript('debate-1');
    });

    expect(mocks.useQuery).toHaveBeenCalledTimes(7);
    for (const [options] of mocks.useQuery.mock.calls) {
      expect(options).toMatchObject({ retry: false, refetchOnReconnect: false, refetchOnWindowFocus: false });
      const { queryKey, refetchInterval } = options as QueryOptions & { refetchInterval?: IntervalFn };
      if (JSON.stringify(queryKey) === JSON.stringify(debateQueryKeys.media('debate-1'))) {
        // The media read polls only when a caller asks it to (GEO-3925); this one did not.
        expect(refetchInterval?.(mediaQuery('preparing'))).toBe(false);
      } else {
        expect(options).not.toHaveProperty('refetchInterval');
      }
    }
  });

  // GEO-3925. The download step polls while the moments files are being made, for at most 15 min.
  describe('moments export poll', () => {
    const lastInterval = () =>
      (mocks.useQuery.mock.calls.at(-1)?.[0] as { refetchInterval: IntervalFn }).refetchInterval;

    afterEach(() => {
      vi.useRealTimers();
    });

    it('polls every 10 s while preparing with the flag on, and not once ready', () => {
      renderHook(() => useDebateMedia('debate-1', true, { pollMomentExport: true }));
      expect(lastInterval()(mediaQuery('preparing'))).toBe(10_000);
      expect(lastInterval()(mediaQuery('ready'))).toBe(false);
      expect(lastInterval()(mediaQuery('unavailable'))).toBe(false);
      expect(lastInterval()(mediaQuery(null))).toBe(false);
      expect(lastInterval()({ state: { data: undefined } })).toBe(false);
    });

    it('stops when the step closes, and starts again when it reopens', () => {
      let poll = true;
      const { rerender } = renderHook(() => useDebateMedia('debate-1', true, { pollMomentExport: poll }));
      expect(lastInterval()(mediaQuery('preparing'))).toBe(10_000);
      poll = false;
      rerender();
      expect(lastInterval()(mediaQuery('preparing'))).toBe(false);
      poll = true;
      rerender();
      expect(lastInterval()(mediaQuery('preparing'))).toBe(10_000);
    });

    it('shows the answer to a moments request at once', async () => {
      const { result } = renderHook(() => useRequestDebateMomentExport());
      const media = { artifacts: [], moment_export: { status: 'preparing', moment_count: 5, reduced_clips: 0 } };
      await (result.current as unknown as { onSuccess: (media: unknown, id: string) => Promise<void> }).onSuccess(
        media,
        'debate-1'
      );
      expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(debateQueryKeys.media('debate-1'), media);
    });

    it('does not poll a disabled read', () => {
      renderHook(() => useDebateMedia('debate-1', false, { pollMomentExport: true }));
      expect(lastInterval()(mediaQuery('preparing'))).toBe(false);
    });

    it('gives up 15 minutes after polling began, and a reopened step gets its own 15', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));
      let poll = true;
      const { rerender } = renderHook(() => useDebateMedia('debate-1', true, { pollMomentExport: poll }));
      vi.setSystemTime(new Date('2026-12-08T12:14:59Z'));
      expect(lastInterval()(mediaQuery('preparing'))).toBe(10_000);
      vi.setSystemTime(new Date('2026-12-08T12:15:00Z'));
      expect(lastInterval()(mediaQuery('preparing'))).toBe(false);

      poll = false;
      rerender();
      poll = true;
      rerender();
      vi.setSystemTime(new Date('2026-12-08T12:29:00Z'));
      expect(lastInterval()(mediaQuery('preparing'))).toBe(10_000);
    });
  });

  // GEO-2650. The rematch session had no polling at all, so a push that never arrived meant the
  // request never appeared — and the push has a 30-second failure budget, because a silently dead
  // socket is not noticed until the next heartbeat. Every other link measures far below that: the
  // outbox publishes rematch events in 1.28s average and 2.27s worst over the last week, and the
  // client coalesces invalidations for 50ms.
  //
  // Gated on presence rather than attention for the reason the activity poll already learned: a
  // visible tab behind the focused window is exactly where someone waits for an opponent.
  it('polls the rematch session on a visible tab, including one that is not focused', () => {
    mocks.attention = false;
    mocks.visible = true;

    const { rerender } = renderHook(() => useDebateRematch('rematch-1'));
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: 5_000 });

    // A hidden tab has nobody watching the picker.
    mocks.visible = false;
    rerender();
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: false });
  });

  // Activity gates the incoming-request popup, and the socket has two ways to be deaf: reconnect
  // backoff, and an ERROR frame that pauses live updates without scheduling a reconnect. Neither
  // recovers on its own, and the shared options switch off React Query's focus and reconnect
  // refetches — so without this a request waited on a remount to appear (GEO-2638).
  it('polls activity while on screen, faster while the gateway is paused, and refetches on return', () => {
    const { rerender } = renderHook(() => useDebateActivity());
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: 30_000 });
    expect(mocks.queryRefetch).not.toHaveBeenCalled();

    // A paused gateway means this is the only thing still asking, so it asks more often.
    mocks.gatewayPaused = true;
    rerender();
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: 10_000 });

    // A hidden tab has no popup to draw, paused or not.
    mocks.visible = false;
    rerender();
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: false });

    mocks.visible = true;
    rerender();
    expect(mocks.queryRefetch).toHaveBeenCalledTimes(1);
  });

  // GEO-2650. The gate used to be attention, which additionally requires `document.hasFocus()`, so
  // a tab sitting open on screen behind whatever window the viewer was typing in did not poll at
  // all — and the incoming-request popup is by definition the thing that arrives while you are
  // looking somewhere else. That left the socket as the sole delivery path for the exact case this
  // poll exists to cover, which is how a request still took ~36 seconds after GEO-2638.
  it('keeps polling activity on a visible tab that is not the focused window', () => {
    mocks.attention = false;
    mocks.visible = true;

    renderHook(() => useDebateActivity());

    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: 30_000 });
  });

  // Regaining focus without a visibility change is its own return: the poll was already running, but
  // someone who just clicked back in is the most likely person to be waiting on a popup.
  it('refetches activity when focus returns to an already-visible tab', () => {
    mocks.attention = false;
    const { rerender } = renderHook(() => useDebateActivity());
    expect(mocks.queryRefetch).not.toHaveBeenCalled();

    mocks.attention = true;
    rerender();

    expect(mocks.queryRefetch).toHaveBeenCalledTimes(1);
  });

  it('polls profile eligibility every thirty seconds only while foregrounded and refetches on return', () => {
    const { rerender } = renderHook(() => useDebateProfile('profile-b'));
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: 30_000 });
    expect(mocks.queryRefetch).not.toHaveBeenCalled();

    mocks.attention = false;
    rerender();
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ refetchInterval: false });

    mocks.attention = true;
    rerender();
    expect(mocks.queryRefetch).toHaveBeenCalledTimes(1);
  });

  it('invalidates the challenged profile after an availability rejection', () => {
    const { result } = renderHook(() => useCreateDebateChallenge());
    const mutation = result.current as unknown as {
      onError(error: Error, request: { recipient_profile_space_id: string }): void;
    };

    mutation.onError(new GeoChatRequestError('Unavailable', 'challenge_unavailable', 400), {
      recipient_profile_space_id: 'profile-b',
    });

    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['debates', 'account', 'user-a', 'profile', 'profile-b'],
    });
  });

  // The rematch voice token is the one query whose cache policy is load-bearing rather than a
  // freshness preference: `<LiveKitRoom>` cannot be handed a new token while it is mounted, so the
  // token has to be stable for as long as the room lives — and gone the moment the dock stops using
  // it, because the backend mints these with a five-minute expiry.
  it('holds the rematch voice token for the life of the room and drops it on the way out', () => {
    renderHook(() => useRematchLiveKitJoin('rematch-1', true));

    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({
      queryKey: ['rematch-livekit', 'user-a', 'rematch-1'],
      staleTime: Infinity,
      gcTime: 0,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
      enabled: true,
    });
  });

  // The key deliberately sits outside the `rematch` prefix the gateway invalidates on every rematch
  // change: a refetch there would swap the token under a live room and disconnect the call.
  it('keeps the voice token clear of the rematch invalidation prefix', () => {
    renderHook(() => {
      useDebateRematch('rematch-1');
      useRematchLiveKitJoin('rematch-1', true);
    });

    const [rematchKey, tokenKey] = mocks.useQuery.mock.calls.map(([options]) => (options as QueryOptions).queryKey);
    expect(tokenKey.slice(0, rematchKey.length)).not.toEqual(rematchKey);
  });

  // Every one of these is a permanent answer: no LiveKit config, no such session, not a participant,
  // or a session past the point where voice is offered. Retrying only delays the fallback UI.
  it('does not retry a voice token the backend has refused outright', () => {
    renderHook(() => useRematchLiveKitJoin('rematch-1', true));
    const { retry } = mocks.useQuery.mock.calls.at(-1)?.[0] as {
      retry: (failureCount: number, error: Error) => boolean;
    };

    for (const status of [400, 403, 404, 503]) {
      expect(retry(0, new GeoChatRequestError('nope', null, status))).toBe(false);
    }
    // A transient failure still gets its two attempts.
    expect(retry(0, new GeoChatRequestError('boom', null, 500))).toBe(true);
    expect(retry(2, new GeoChatRequestError('boom', null, 500))).toBe(false);
  });

  it('never asks for a voice token the dock has not enabled', () => {
    renderHook(() => useRematchLiveKitJoin('rematch-1', false));
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ enabled: false });

    mocks.authenticated = false;
    renderHook(() => useRematchLiveKitJoin('rematch-1', true));
    expect(mocks.useQuery.mock.calls.at(-1)?.[0]).toMatchObject({ enabled: false });
  });

  it('registers only authenticated space and debate scopes', () => {
    const { rerender } = renderHook(() => {
      useDebateClaims('space-1', ['claim-1'], true);
      useSpaceDebates('space-1', true);
      useDebate('debate-1', true);
      useDebateMedia('debate-1', true);
      useDebateTranscript('debate-1');
    });

    expect(mocks.useScope.mock.calls).toEqual([
      [{ scope: 'space', space_id: 'space-1' }, true],
      [{ scope: 'space', space_id: 'space-1' }, true],
      [{ scope: 'debate', debate_id: 'debate-1' }, true],
      [{ scope: 'debate', debate_id: 'debate-1' }, true],
      [{ scope: 'debate', debate_id: 'debate-1' }, true],
    ]);

    mocks.authenticated = false;
    mocks.useScope.mockClear();
    rerender();
    expect(mocks.useScope.mock.calls.every(([, enabled]) => enabled === false)).toBe(true);
  });
});

describe('useSaveDebateSchedule analytics', () => {
  const saved = {
    is_set: true,
    schedule: {
      timezone: 'UTC',
      slot_minutes: 30,
      recurring: [{ weekday: 1, start: '09:00', end: '12:00' }],
      dated: [],
    },
  };

  // The editor closes on Save, so the event rides on the mutation rather than on a caller that may
  // have unmounted by the time the server answers.
  it('records the saved week, and whether it is the first one, from the cache before the write', () => {
    mocks.queryClient.getQueryData.mockReturnValue({ is_set: false });
    const { result } = renderHook(() => useSaveDebateSchedule({ surface: 'hub_banner' }));
    const options = result.current as unknown as {
      onMutate: () => () => boolean;
      onSuccess: (response: typeof saved, blocks: unknown, isCurrent: () => boolean) => void;
    };

    options.onSuccess(saved, [], options.onMutate());

    expect(mocks.debateScheduleSaved).toHaveBeenCalledWith(
      [expect.objectContaining({ kind: 'recurring', weekday: 0, start: 540, end: 720 })],
      { surface: 'hub_banner', isFirstSchedule: true }
    );
  });

  it('calls a save over an existing schedule an edit', () => {
    mocks.queryClient.getQueryData.mockReturnValue({ is_set: true });
    const { result } = renderHook(() => useSaveDebateSchedule({ surface: 'navbar' }));
    (
      result.current as unknown as {
        onSuccess: (response: typeof saved, blocks: unknown, isCurrent: () => boolean) => void;
      }
    ).onSuccess(saved, [], () => true);

    expect(mocks.debateScheduleSaved).toHaveBeenLastCalledWith(expect.any(Array), {
      surface: 'navbar',
      isFirstSchedule: false,
    });
  });

  it('stays quiet when the account changed between Save and the answer, and still stores the week', () => {
    mocks.debateScheduleSaved.mockClear();
    mocks.queryClient.setQueryData.mockClear();
    const { result } = renderHook(() => useSaveDebateSchedule({ surface: 'navbar' }));
    (
      result.current as unknown as {
        onSuccess: (response: typeof saved, blocks: unknown, isCurrent: () => boolean) => void;
      }
    ).onSuccess(saved, [], () => false);

    expect(mocks.debateScheduleSaved).not.toHaveBeenCalled();
    expect(mocks.queryClient.setQueryData).toHaveBeenCalled();
  });

  // Anyone's week flags which of their times the viewer is free for, from this schedule.
  it('refreshes Find a time and every open week', () => {
    mocks.queryClient.invalidateQueries.mockClear();
    const { result } = renderHook(() => useSaveDebateSchedule({ surface: 'navbar' }));
    (
      result.current as unknown as {
        onSuccess: (response: typeof saved, blocks: unknown, isCurrent: () => boolean) => void;
      }
    ).onSuccess(saved, [], () => true);

    const keys = mocks.queryClient.invalidateQueries.mock.calls.map(([filters]) => filters?.queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([
        debateQueryKeys.schedulablePeopleRoot('user-a'),
        debateQueryKeys.peerScheduleRoot('user-a'),
      ])
    );
  });
});
