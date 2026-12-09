import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from '~/core/debates/api';

import type { SpaceChatRoom } from './api';
import {
  READ_CURSOR_DELAY_MS,
  READ_CURSOR_RETRIES,
  RETRY_AFTER_MAX_MS,
  retryDelay,
  useMarkChannelRead,
  useMarkThreadRead,
  withWrittenRoom,
} from './channel-hooks';
import { getShownChatRoom } from './shown-room';
import { type SpaceChatRoomsData, spaceChatQueryKeys } from './state';

const accounts = vi.hoisted(() => ({
  a: { accountKey: 'acct', getPrivyIdentityToken: async () => 'token' },
  b: { accountKey: 'acct-b', getPrivyIdentityToken: async () => 'token-b' },
}));
const mocks = vi.hoisted(() => ({
  markRead: vi.fn(),
  markThreadRead: vi.fn(),
  refreshUnread: vi.fn(),
  auth: null as { accountKey: string; getPrivyIdentityToken: () => Promise<string> } | null,
}));
vi.mock('~/core/notifications/bell-keys', () => ({ refreshUnreadAfterRead: mocks.refreshUnread }));
vi.mock('./api', async importOriginal => ({
  ...(await importOriginal<typeof import('./api')>()),
  markSpaceChatRoomRead: mocks.markRead,
  markSpaceChatThreadRead: mocks.markThreadRead,
}));
vi.mock('./hooks', () => ({ useSpaceChatAuth: () => ({ ready: true, auth: mocks.auth, settingUp: false }) }));

const room: SpaceChatRoom = { id: 'r1', public_dao_space_id: 'p', space_id: 's', kind: 'channel', key: 'k' };
let hidden = false;

function setHidden(next: boolean) {
  hidden = next;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

function renderRead(initial: { newestId: string; room?: SpaceChatRoom }) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    ({ newestId, room: shown = room }: { newestId: string; room?: SpaceChatRoom }) =>
      useMarkChannelRead(shown, newestId, true),
    { wrapper, initialProps: initial }
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  mocks.auth = accounts.a;
  // The top of each jittered backoff, so retry times are exact; tests that need another draw set it.
  vi.spyOn(Math, 'random').mockReturnValue(1);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => (hidden ? 'hidden' : 'visible'));
  mocks.markRead.mockReset();
  mocks.markRead.mockResolvedValue(undefined);
  mocks.markThreadRead.mockReset();
  mocks.refreshUnread.mockReset();
  mocks.markThreadRead.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('useMarkChannelRead', () => {
  it('writes once for a burst, with the newest id, after the delay', () => {
    const { rerender } = renderRead({ newestId: '01' });
    rerender({ newestId: '02' });
    rerender({ newestId: '03' });
    expect(mocks.markRead).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(READ_CURSOR_DELAY_MS);
    });
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
    expect(mocks.markRead).toHaveBeenCalledWith('r1', '03', expect.anything());
  });

  it('reads the badge again after a channel write lands', async () => {
    renderRead({ newestId: '01' });
    act(() => {
      vi.advanceTimersByTime(READ_CURSOR_DELAY_MS);
    });
    await act(async () => {});
    expect(mocks.refreshUnread).toHaveBeenCalledTimes(1);
  });

  it('retries a failed write with backoff while shown, and not a refused one', async () => {
    const after = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    mocks.markRead.mockRejectedValueOnce(new GeoChatRequestError('down', null, 503)).mockResolvedValue(undefined);
    const { rerender } = renderRead({ newestId: '01' });
    await after(READ_CURSOR_DELAY_MS);
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markRead).toHaveBeenCalledTimes(2);
    expect(mocks.refreshUnread).toHaveBeenCalledTimes(1);

    mocks.markRead.mockRejectedValue(new GeoChatRequestError('no', 'forbidden', 403));
    rerender({ newestId: '02' });
    await after(READ_CURSOR_DELAY_MS);
    await after(READ_CURSOR_DELAY_MS * 16);
    expect(mocks.markRead).toHaveBeenCalledTimes(3);
  });

  it('does not retry a failed write after the account or the room changes', async () => {
    const after = async (ms: number) => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    };
    const fails: Array<(error: unknown) => void> = [];
    mocks.markRead.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          fails.push(reject);
        })
    );
    const { rerender } = renderRead({ newestId: '01' });
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
    mocks.auth = accounts.b;
    rerender({ newestId: '01', room: { ...room, last_read_message_id: '01' } });
    await act(async () => {
      fails[0]?.(new GeoChatRequestError('down', null, 503));
    });
    await after(READ_CURSOR_DELAY_MS * 16);
    expect(mocks.markRead).toHaveBeenCalledTimes(1);

    // Another room: the first room's write is sent at once, and doesn't retry after it fails.
    rerender({ newestId: '02', room: { ...room, last_read_message_id: null } });
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markRead).toHaveBeenCalledTimes(2);
    rerender({ newestId: '02', room: { ...room, id: 'r2', last_read_message_id: '02' } });
    await act(async () => {
      fails[1]?.(new GeoChatRequestError('down', null, 503));
    });
    await after(READ_CURSOR_DELAY_MS * 16);
    expect(mocks.markRead).toHaveBeenCalledTimes(2);
  });

  it('writes what is pending when the tab hides, and nothing while hidden', () => {
    const { rerender } = renderRead({ newestId: '01' });
    setHidden(true);
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
    rerender({ newestId: '02' });
    act(() => {
      vi.advanceTimersByTime(READ_CURSOR_DELAY_MS * 2);
    });
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
    setHidden(false);
    act(() => {
      vi.advanceTimersByTime(READ_CURSOR_DELAY_MS);
    });
    expect(mocks.markRead).toHaveBeenLastCalledWith('r1', '02', expect.anything());
  });

  it('marks the channel shown while its tab is visible, and clears it on hide and unmount', () => {
    const { unmount } = renderRead({ newestId: '01' });
    expect(getShownChatRoom()).toBe('r1');
    setHidden(true);
    expect(getShownChatRoom()).toBeNull();
    setHidden(false);
    expect(getShownChatRoom()).toBe('r1');
    unmount();
    expect(getShownChatRoom()).toBeNull();
  });

  it('writes at once when the window loses focus or the channel closes', () => {
    const { rerender, unmount } = renderRead({ newestId: '01' });
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(mocks.markRead).toHaveBeenCalledTimes(1);
    rerender({ newestId: '02' });
    unmount();
    expect(mocks.markRead).toHaveBeenCalledTimes(2);
    expect(mocks.markRead).toHaveBeenLastCalledWith('r1', '02', expect.anything());
  });
});

describe('useMarkChannelRead with replies past the newest root (GEO-3885)', () => {
  function renderCounted(lastRead: string | null, newestId: string) {
    const counted = { ...room, unread_count: 2, last_read_message_id: lastRead };
    const client = new QueryClient();
    const key = spaceChatQueryKeys.rooms('s', 'acct', true);
    client.setQueryData(key, { supported: true, rooms: [counted], channelsEnabled: true, canManageChannels: false });
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    renderHook(() => useMarkChannelRead(counted, newestId, true), { wrapper });
    act(() => {
      vi.advanceTimersByTime(READ_CURSOR_DELAY_MS);
    });
    return client.getQueryData<SpaceChatRoomsData>(key)!.rooms[0];
  }

  it.each(['05', '09'])('clears a badge with the cursor at %s, and never moves the cursor back', lastRead => {
    expect(renderCounted(lastRead, '05')).toMatchObject({ unread_count: 0, last_read_message_id: lastRead });
    expect(mocks.markRead).not.toHaveBeenCalled();
  });

  it('still moves the cursor to a newer root', () => {
    expect(renderCounted('03', '05')).toMatchObject({ unread_count: 0, last_read_message_id: '05' });
    expect(mocks.markRead).toHaveBeenCalledWith('r1', '05', expect.anything());
  });
});

describe('retryDelay', () => {
  it('waits a random time up to the backoff, so viewers spread out', () => {
    vi.mocked(Math.random).mockReturnValue(0.25);
    expect(retryDelay(new TypeError('Failed to fetch'), 0)).toBe(READ_CURSOR_DELAY_MS * 0.25);
    expect(retryDelay(new GeoChatRequestError('down', null, 500), 2)).toBe(READ_CURSOR_DELAY_MS * 4 * 0.25);
  });

  it('waits what Retry-After says on a 429 or 503', () => {
    expect(retryDelay(new GeoChatRequestError('slow', null, 429, 12_000), 0)).toBe(12_000);
    expect(retryDelay(new GeoChatRequestError('busy', null, 503, 30_000), 1)).toBe(30_000);
    // Elsewhere it is the jittered backoff.
    expect(retryDelay(new GeoChatRequestError('down', null, 500, 30_000), 0)).toBe(READ_CURSOR_DELAY_MS);
  });

  it('leaves a Retry-After past the cap to the next reply or view', () => {
    expect(retryDelay(new GeoChatRequestError('busy', null, 503, RETRY_AFTER_MAX_MS), 0)).toBe(RETRY_AFTER_MAX_MS);
    expect(retryDelay(new GeoChatRequestError('busy', null, 503, RETRY_AFTER_MAX_MS + 1), 0)).toBeNull();
    // Past setTimeout's range, which would otherwise fire at once.
    expect(retryDelay(new GeoChatRequestError('slow', null, 429, 2 ** 31), 0)).toBeNull();
  });

  it('treats a garbage Retry-After as absent, and uses the jittered backoff', () => {
    vi.mocked(Math.random).mockReturnValue(0.5);
    for (const garbage of [Number.NaN, Number.POSITIVE_INFINITY, -1_000]) {
      expect(retryDelay(new GeoChatRequestError('slow', null, 429, garbage), 1)).toBe(READ_CURSOR_DELAY_MS);
    }
  });

  it('gives up on a 4xx, and after the last retry', () => {
    expect(retryDelay(new GeoChatRequestError('no', 'forbidden', 403), 0)).toBeNull();
    expect(retryDelay(new GeoChatRequestError('down', null, 503), READ_CURSOR_RETRIES)).toBeNull();
  });
});

describe('withWrittenRoom', () => {
  const held: SpaceChatRoom = {
    ...room,
    name: 'markets',
    version: 1,
    can_post: true,
    can_reply: true,
    can_moderate: true,
    unread_count: 4,
    last_read_message_id: '01',
  };
  const list = (rooms: SpaceChatRoom[]) => ({ supported: true, rooms, channelsEnabled: true, canManageChannels: true });

  it('merges an update over the held row and keeps the viewer fields', () => {
    const written = { ...room, name: 'prices', slow_mode: true, version: 2 };
    expect(withWrittenRoom(list([held]), written, true).rooms).toEqual([
      { ...held, name: 'prices', slow_mode: true, version: 2 },
    ]);
  });

  it('drops an archived row only from a list without archived channels', () => {
    const written = { ...room, archived: true, version: 2 };
    expect(withWrittenRoom(list([held]), written, false).rooms).toEqual([]);
    expect(withWrittenRoom(list([held]), written, true).rooms[0]).toMatchObject({ archived: true, unread_count: 4 });
  });

  it('adds a created channel the editor can post in and moderate', () => {
    const created = { ...room, id: 'r2', name: 'desk', version: 1 };
    expect(withWrittenRoom(list([held]), created, true).rooms[1]).toEqual({
      ...created,
      can_post: true,
      can_reply: true,
      can_moderate: true,
      unread_count: 0,
    });
  });
});

describe('useMarkThreadRead', () => {
  type Props = { rootId: string | null; newestId: string | null; showing: boolean };
  function renderThread(initial: Props) {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(({ rootId, newestId, showing }: Props) => useMarkThreadRead(rootId, newestId, showing), {
      wrapper,
      initialProps: initial,
    });
  }
  const tick = () =>
    act(() => {
      vi.advanceTimersByTime(READ_CURSOR_DELAY_MS);
    });

  it('writes the newest reply within the delay, once per burst, dashless', () => {
    const { rerender } = renderThread({ rootId: 'aa-bb', newestId: '01', showing: true });
    rerender({ rootId: 'aa-bb', newestId: '02', showing: true });
    expect(mocks.markThreadRead).not.toHaveBeenCalled();
    tick();
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
    expect(mocks.markThreadRead).toHaveBeenCalledWith('aabb', '02', expect.anything());
  });

  it('writes at most once per delay while replies keep arriving', () => {
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    tick();
    rerender({ rootId: 'r', newestId: '02', showing: true });
    act(() => {
      vi.advanceTimersByTime(READ_CURSOR_DELAY_MS - 1);
    });
    rerender({ rootId: 'r', newestId: '03', showing: true });
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(2);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('r', '03', expect.anything());
  });

  it('writes nothing while not shown, or before the thread is read, or again for the same reply', () => {
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: false });
    tick();
    rerender({ rootId: 'r', newestId: null, showing: true });
    tick();
    expect(mocks.markThreadRead).not.toHaveBeenCalled();
    rerender({ rootId: 'r', newestId: '01', showing: true });
    tick();
    rerender({ rootId: 'r', newestId: '01', showing: true });
    tick();
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
  });

  it('flushes at once when hidden, the tab hides, or the thread closes', () => {
    const { rerender, unmount } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    rerender({ rootId: 'r', newestId: '01', showing: false });
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
    rerender({ rootId: 'r', newestId: '02', showing: true });
    setHidden(true);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(2);
    setHidden(false);
    rerender({ rootId: 'r', newestId: '03', showing: true });
    unmount();
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(3);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('r', '03', expect.anything());
  });

  const settle = () => act(async () => {});
  const after = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  it('retries a failed write with backoff while the thread is shown, then counts it written', async () => {
    mocks.markThreadRead
      .mockRejectedValueOnce(new GeoChatRequestError('down', null, 503))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(undefined);
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(2);
    await after(READ_CURSOR_DELAY_MS * 2);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(3);
    expect(mocks.refreshUnread).toHaveBeenCalledTimes(1);

    // Written now: the same reply isn't sent again.
    rerender({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS * 8);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(3);
  });

  it('waits Retry-After before writing a thread again', async () => {
    mocks.markThreadRead
      .mockRejectedValueOnce(new GeoChatRequestError('slow', null, 429, 12_000))
      .mockResolvedValue(undefined);
    renderThread({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    await after(12_000 - 1);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
    await after(1);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(2);
  });

  it('gives up after the last retry, and retries nothing once the thread closes', async () => {
    mocks.markThreadRead.mockRejectedValue(new GeoChatRequestError('down', null, 502));
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS * 2 ** (READ_CURSOR_RETRIES + 1));
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(READ_CURSOR_RETRIES + 1);

    mocks.markThreadRead.mockClear();
    rerender({ rootId: 'r', newestId: '02', showing: true });
    rerender({ rootId: 'r', newestId: '02', showing: false });
    await settle();
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
    await after(READ_CURSOR_DELAY_MS * 16);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
  });

  it('does not retry a 404, nor write that root again', async () => {
    mocks.markThreadRead.mockRejectedValue(new GeoChatRequestError('not found', 'not_found', 404));
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    await after(READ_CURSOR_DELAY_MS * 8);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
    rerender({ rootId: 'r', newestId: '02', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);

    // Another root still writes.
    mocks.markThreadRead.mockResolvedValue(undefined);
    rerender({ rootId: 'r2', newestId: '03', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('r2', '03', expect.anything());
  });

  it("does not retry the last account's failed write after the account changes", async () => {
    let fail: (error: unknown) => void = () => undefined;
    mocks.markThreadRead.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        })
    );
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    mocks.auth = accounts.b;
    rerender({ rootId: 'r', newestId: null, showing: true });
    await act(async () => {
      fail(new GeoChatRequestError('down', null, 503));
    });
    await after(READ_CURSOR_DELAY_MS * 16);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
  });

  it('writes the same reply again for another account, and drops what the last one had pending', async () => {
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('r', '01', accounts.a);

    // A reply pending for account A is dropped when B signs in.
    rerender({ rootId: 'r', newestId: '02', showing: true });
    mocks.auth = accounts.b;
    rerender({ rootId: 'r', newestId: '01', showing: true });
    await after(READ_CURSOR_DELAY_MS);
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(2);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('r', '01', accounts.b);
  });

  it('reads the badge again after a write lands, and not after a failed one', async () => {
    const { rerender } = renderThread({ rootId: 'r', newestId: '01', showing: true });
    tick();
    await act(async () => {});
    expect(mocks.refreshUnread).toHaveBeenCalledTimes(1);
    mocks.markThreadRead.mockRejectedValue(new Error('404'));
    rerender({ rootId: 'r', newestId: '02', showing: true });
    tick();
    await act(async () => {});
    expect(mocks.refreshUnread).toHaveBeenCalledTimes(1);
  });

  it('ignores a failed write', async () => {
    mocks.markThreadRead.mockRejectedValue(new Error('404'));
    renderThread({ rootId: 'r', newestId: '01', showing: true });
    tick();
    await act(async () => {});
    expect(mocks.markThreadRead).toHaveBeenCalledTimes(1);
  });
});
