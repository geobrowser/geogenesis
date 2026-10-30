import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { lobbyLiveDebateKey, useLobbyLiveDebate } from './use-lobby-live-debate';
import { WatchTurnClock } from './watch-turn-clock';

const mocks = vi.hoisted(() => ({ live: vi.fn(), scope: vi.fn() }));
vi.mock('./lobby-watch-api', () => ({ getLobbyLiveDebate: mocks.live }));
vi.mock('../../debate-gateway', () => ({ useDebateGatewayScope: mocks.scope }));
vi.mock('../../hooks', () => ({
  debateQueryKeys: { debate: (id: string) => ['debates', 'detail', id.replaceAll('-', '').toLowerCase()] },
  useGeoChatAuth: () => ({ accountKey: 'acct', getPrivyIdentityToken: async () => 'privy' }),
}));
vi.mock('../../matchmaking/use-request-countdown', async importOriginal => ({
  ...(await importOriginal<object>()),
  useServerNow: () => Date.parse('2026-10-30T12:00:00Z'),
}));

afterEach(() => {
  cleanup();
  mocks.live.mockReset();
  mocks.scope.mockReset();
});

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe('useLobbyLiveDebate', () => {
  it('sits under the debate’s detail key, so the gateway’s debate events refetch it', () => {
    expect(lobbyLiveDebateKey('L-1', 'D-1')).toEqual(['debates', 'detail', 'd1', 'lobby-live', 'l1']);
  });

  it('reads /live once watching, with the debate scope for members only', async () => {
    mocks.live.mockResolvedValue({ debate: { id: 'd1' }, watcher_count: 2 });
    const { result, rerender } = renderHook(
      (props: { watching: boolean; guest: boolean }) => useLobbyLiveDebate({ lobbyId: 'l1', debateId: 'd1', ...props }),
      { wrapper, initialProps: { watching: false, guest: false } }
    );
    expect(mocks.live).not.toHaveBeenCalled();
    expect(mocks.scope).toHaveBeenLastCalledWith({ scope: 'debate', debate_id: 'd1' }, false, { watchOnly: true });

    rerender({ watching: true, guest: false });
    await waitFor(() => expect(result.current.data).toEqual({ id: 'd1' }));
    // Signed in: fresh and per person, so it carries the account.
    expect(mocks.live).toHaveBeenCalledWith(
      'l1',
      'd1',
      expect.objectContaining({ auth: expect.objectContaining({ accountKey: 'acct' }) })
    );
    expect(mocks.scope).toHaveBeenLastCalledWith({ scope: 'debate', debate_id: 'd1' }, true, { watchOnly: true });

    rerender({ watching: true, guest: true });
    expect(mocks.scope).toHaveBeenLastCalledWith({ scope: 'debate', debate_id: 'd1' }, false, { watchOnly: true });
  });
});

describe('WatchTurnClock', () => {
  it('counts down the turn in progress and is quiet otherwise', () => {
    const { rerender } = render(
      <WatchTurnClock debate={{ status: 'in_progress', turn_ends_at: '2026-10-30T12:01:05Z' }} />
    );
    expect(screen.getByTestId('watch-turn-clock')).toHaveTextContent('Turn ends in 1:05');
    rerender(<WatchTurnClock debate={{ status: 'thanking', turn_ends_at: '2026-10-30T12:01:05Z' }} />);
    expect(screen.queryByTestId('watch-turn-clock')).toBeNull();
    rerender(<WatchTurnClock debate={{ status: 'in_progress', turn_ends_at: null }} />);
    expect(screen.queryByTestId('watch-turn-clock')).toBeNull();
  });
});
