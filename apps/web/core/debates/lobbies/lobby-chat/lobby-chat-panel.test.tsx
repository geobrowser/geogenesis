import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DebateLobbyChatViewer } from '../../api';
import type { LobbyPageView } from '../lobby-view';
import { LobbyChatPanel } from './lobby-chat-panel';

const mocks = vi.hoisted(() => ({
  guest: false,
  pageViewer: null as DebateLobbyChatViewer | null,
}));

vi.mock('./use-lobby-chat', () => ({
  useLobbyChat: () => ({
    messages: [
      {
        id: 'm1',
        author: { id: 'other', name: 'Other', avatarUrl: null, avatarSeed: 'other' },
        body: 'hi',
        createdAt: '2026-10-30T12:00:00Z',
        editedAt: null,
        deleted: false,
      },
    ],
    status: 'ready',
    viewer: mocks.pageViewer,
    refetch: vi.fn(),
    send: vi.fn(),
    edit: vi.fn(),
    remove: vi.fn(),
  }),
}));
vi.mock('../lobby-guest-hooks', () => ({ useIsLobbyGuest: () => mocks.guest }));
vi.mock('../lobby-guest-sign-in', () => ({ useLobbyGuestSignIn: () => vi.fn() }));
vi.mock('../../use-current-geo-chat-user-id', () => ({ useCurrentGeoChatUserId: () => 'me' }));

afterEach(() => {
  cleanup();
  mocks.guest = false;
  mocks.pageViewer = null;
});

function lobby(chat: DebateLobbyChatViewer | null | undefined): LobbyPageView {
  return {
    lobby_id: 'l1',
    members: [],
    viewer: { kind: 'member', chat },
  } as unknown as LobbyPageView;
}

const flags = (overrides: Partial<DebateLobbyChatViewer> = {}): DebateLobbyChatViewer => ({
  can_post: true,
  cannot_post_reason: null,
  can_delete_any: false,
  ...overrides,
});

describe('LobbyChatPanel', () => {
  it('reads the lobby chat’s flags from the lobby view over the page’s', () => {
    mocks.pageViewer = flags({ can_post: true, can_delete_any: false });
    render(
      <LobbyChatPanel
        lobby={lobby(flags({ can_post: false, cannot_post_reason: 'lobby_not_present', can_delete_any: true }))}
        target={{ kind: 'lobby', lobbyId: 'l1' }}
      />
    );
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete message' })).toBeInTheDocument();
  });

  it('falls back to the page’s flags from a geo-chat without them on the view', () => {
    mocks.pageViewer = flags({ can_delete_any: true });
    render(<LobbyChatPanel lobby={lobby(undefined)} target={{ kind: 'lobby', lobbyId: 'l1' }} />);
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete message' })).toBeInTheDocument();
  });

  it('opens a debate’s chat exactly while the watch is alive, with the lobby’s delete flag', () => {
    const view = lobby(flags({ can_post: false, cannot_post_reason: 'lobby_not_present', can_delete_any: true }));
    const { rerender } = render(<LobbyChatPanel lobby={view} target={{ kind: 'debate', debateId: 'd1' }} watching />);
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete message' })).toBeInTheDocument();
    rerender(<LobbyChatPanel lobby={view} target={{ kind: 'debate', debateId: 'd1' }} watching={false} />);
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
  });

  it('asks a guest to sign in', () => {
    mocks.guest = true;
    render(<LobbyChatPanel lobby={lobby(flags())} target={{ kind: 'lobby', lobbyId: 'l1' }} />);
    expect(screen.getByRole('button', { name: 'Log in or create an account to chat' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete message' })).toBeNull();
  });
});
