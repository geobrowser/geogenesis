import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from '~/core/debates/api';
import type { SpaceChatRoom } from '~/core/space-chat/api';
import { SPACE_CHAT_ERROR_COPY } from '~/core/space-chat/errors';

import { MEMBER_RECHECK_MS, SPACE_CHAT_COPY, SpaceChatPanel, callThreadState } from './space-chat-panel';
import { SPACE_CHAT_VIEW_COPY } from './space-chat-view';

const SPACE = '0243bd171b651379954685365870e6a6';

const mocks = vi.hoisted(() => ({
  people: new Map() as Map<string, unknown>,
  ready: true,
  authenticated: false,
  settingUp: false,
  canPost: false,
  canModerate: false,
  pending: false,
  access: { isMember: false, isEditor: false, canEdit: false, isLoading: false },
  join: vi.fn(),
  signIn: vi.fn(),
  joinStatus: 'idle' as 'idle' | 'pending' | 'success' | 'error',
  refetchRooms: vi.fn(),
  messages: [] as unknown[],
  send: vi.fn(),
  memberExtra: {} as Record<string, unknown>,
  personId: null as string | null,
  threaded: undefined as boolean | undefined,
  thread: null as unknown,
  markRead: vi.fn(),
  calls: undefined as unknown,
  markThreadRead: vi.fn(),
}));

vi.mock('~/core/debates/hooks', () => ({
  useGeoChatAuth: () => ({ ready: mocks.ready, authenticated: mocks.authenticated }),
}));
vi.mock('~/core/debates/use-current-geo-chat-user-id', () => ({
  useCurrentGeoChatUserId: () => (mocks.authenticated ? 'viewer' : null),
}));
vi.mock('~/core/hooks/use-space', () => ({ useSpace: () => ({ space: { entity: { name: 'Geo' } } }) }));
vi.mock('~/core/hooks/use-join-space', () => ({
  useJoinSpace: () => ({ join: mocks.join, status: mocks.joinStatus, optimisticRequested: false }),
}));
vi.mock('~/core/hooks/use-privy-sign-in', () => ({ usePrivySignIn: () => mocks.signIn }));
vi.mock('~/core/hooks/use-pending-memberships', () => ({ useIsMembershipPending: () => mocks.pending }));
vi.mock('~/core/hooks/use-access-control', () => ({ useAccessControl: () => mocks.access }));
vi.mock('~/core/space-chat/people', () => ({
  useSpaceChatParticipants: () => [],
  useChatPeople: () => mocks.people,
  unknownPerson: (id: string) => ({ id, name: id, avatarUrl: null, avatarSeed: id }),
}));
vi.mock('./call-message-card', () => ({
  CallMessageCard: ({ call, threadLine }: { call: { name: string }; threadLine: React.ReactNode }) => (
    <div data-testid="call-card">
      {call.name}
      {threadLine}
    </div>
  ),
}));
vi.mock('~/core/space-calls/hooks', () => ({ useSpaceCalls: () => ({ data: mocks.calls }) }));
vi.mock('~/core/space-calls/series/past-calls', () => ({ useSpacePastCalls: () => ({ data: undefined }) }));
vi.mock('~/core/space-chat/channel-hooks', () => ({
  useMarkChannelRead: mocks.markRead,
  useMarkThreadRead: mocks.markThreadRead,
}));
vi.mock('~/core/space-chat/hooks', () => ({
  useChatViewer: () => (mocks.authenticated ? { userId: 'viewer', personId: mocks.personId } : null),
  useSpaceChatAuth: () => ({ ready: mocks.ready, auth: null, settingUp: mocks.settingUp }),
  useSpaceChatRooms: () => ({
    data: { supported: true, rooms: [] },
    isError: false,
    refetch: mocks.refetchRooms,
    memberRoom: {
      id: 'room',
      space_id: SPACE,
      kind: 'member',
      can_post: mocks.canPost,
      can_moderate: mocks.canModerate,
      ...mocks.memberExtra,
    },
  }),
  useSpaceChatRoom: () => ({
    state: { messages: mocks.messages, nextBefore: null, pending: [], threaded: mocks.threaded },
    thread: mocks.thread,
    status: 'ready',
    refetch: vi.fn(),
    loadingOlder: false,
    send: mocks.send,
    edit: vi.fn(),
    remove: vi.fn(),
    react: vi.fn(),
  }),
}));

beforeEach(() => {
  mocks.ready = true;
  mocks.authenticated = false;
  mocks.settingUp = false;
  mocks.canPost = false;
  mocks.canModerate = false;
  mocks.messages = [];
  mocks.pending = false;
  mocks.access = { isMember: false, isEditor: false, canEdit: false, isLoading: false };
  mocks.joinStatus = 'idle';
  mocks.join.mockReset();
  mocks.signIn.mockReset();
  mocks.refetchRooms.mockReset();
  mocks.send.mockReset();
  mocks.memberExtra = {};
  mocks.personId = null;
  mocks.threaded = undefined;
  mocks.thread = null;
  mocks.calls = undefined;
  mocks.people = new Map();
});
afterEach(cleanup);

const joinButton = () => screen.queryByRole('button', { name: SPACE_CHAT_VIEW_COPY.join });

describe('SpaceChatPanel composer', () => {
  it('offers a signed-out reader Log in', () => {
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByText('Log in and join Geo to chat.')).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.logIn }));
    expect(mocks.signIn).toHaveBeenCalled();
    expect(mocks.join).not.toHaveBeenCalled();
  });

  it('offers no prompt until sign-in has resolved', () => {
    mocks.ready = false;
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.queryByRole('button', { name: SPACE_CHAT_VIEW_COPY.logIn })).not.toBeInTheDocument();
    expect(screen.queryByText('Log in and join Geo to chat.')).not.toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
  });

  it('offers a signed-in non-member Join space', () => {
    mocks.authenticated = true;
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByText('Members of Geo can post here. Anyone can read.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPACE_CHAT_VIEW_COPY.logIn })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(joinButton()!);
    expect(mocks.join).toHaveBeenCalled();
  });

  it.each([
    ['pending', SPACE_CHAT_VIEW_COPY.join, true],
    ['success', SPACE_CHAT_VIEW_COPY.membershipRequested, true],
    ['error', SPACE_CHAT_VIEW_COPY.joinRetry, false],
  ] as const)('labels Join space while the request is %s', (status, name, disabled) => {
    mocks.authenticated = true;
    mocks.joinStatus = status;
    render(<SpaceChatPanel spaceId={SPACE} />);
    const button = screen.getByRole('button', { name });
    if (disabled) expect(button).toBeDisabled();
    else expect(button).toBeEnabled();
  });

  it('names no space when its name is unknown', () => {
    expect(SPACE_CHAT_COPY.signedOut(null)).toBe('Log in and join this space to chat.');
    expect(SPACE_CHAT_COPY.nonMember(null)).toBe('Members of this space can post here. Anyone can read.');
  });

  it('shows a pending request, then refetches the rooms when it resolves', () => {
    mocks.authenticated = true;
    mocks.pending = true;
    const { rerender } = render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.membershipRequested })).toBeDisabled();
    expect(joinButton()).not.toBeInTheDocument();
    expect(mocks.refetchRooms).not.toHaveBeenCalled();

    mocks.pending = false;
    rerender(<SpaceChatPanel spaceId={SPACE} />);
    expect(mocks.refetchRooms).toHaveBeenCalled();
  });

  it('refetches the rooms on window focus while the viewer cannot post', () => {
    mocks.authenticated = true;
    render(<SpaceChatPanel spaceId={SPACE} />);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(mocks.refetchRooms).toHaveBeenCalledTimes(1);
  });

  it('tells a member geo-chat has not synced yet that posting opens soon', () => {
    mocks.authenticated = true;
    mocks.access = { isMember: true, isEditor: false, canEdit: false, isLoading: false };
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByText(SPACE_CHAT_COPY.joining)).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    expect(mocks.refetchRooms).toHaveBeenCalled();
  });

  describe('a member geo-chat has not synced yet', () => {
    const member = () => {
      mocks.authenticated = true;
      mocks.access = { isMember: true, isEditor: false, canEdit: false, isLoading: false };
    };
    const after = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it('is re-checked at 15s, 30s, then every 60s, and no more after the last step', () => {
      member();
      render(<SpaceChatPanel spaceId={SPACE} />);
      mocks.refetchRooms.mockClear();
      after(14_999);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(0);
      after(1);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(1);
      after(30_000);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(2);
      after(59_999);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(2);
      after(1);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(3);
      const total = MEMBER_RECHECK_MS.reduce((sum, ms) => sum + ms, 0);
      after(total - 105_000);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(MEMBER_RECHECK_MS.length);
      after(60 * 60_000);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(MEMBER_RECHECK_MS.length);
    });

    it('still refetches on window focus once the schedule has stopped', () => {
      member();
      render(<SpaceChatPanel spaceId={SPACE} />);
      after(60 * 60_000);
      mocks.refetchRooms.mockClear();
      act(() => void window.dispatchEvent(new Event('focus')));
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(1);
    });

    it('is not re-checked while the account is setting up, and is once geo-chat accepts it', () => {
      member();
      mocks.settingUp = true;
      const { rerender } = render(<SpaceChatPanel spaceId={SPACE} />);
      act(() => void window.dispatchEvent(new Event('focus')));
      after(60 * 60_000);
      expect(mocks.refetchRooms).not.toHaveBeenCalled();

      mocks.settingUp = false;
      rerender(<SpaceChatPanel spaceId={SPACE} />);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(1);
      after(15_000);
      expect(mocks.refetchRooms).toHaveBeenCalledTimes(2);
    });
  });

  it('gives a member who can post the composer', () => {
    mocks.authenticated = true;
    mocks.canPost = true;
    mocks.access = { isMember: true, isEditor: false, canEdit: false, isLoading: false };
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(mocks.refetchRooms).not.toHaveBeenCalled();
  });
});

describe('SpaceChatPanel for someone blocked from the chat', () => {
  const NOTICE = SPACE_CHAT_ERROR_COPY.blocked;
  const wire = (id: string, author: string, extra: Record<string, unknown> = {}) => ({
    id,
    author_id: author,
    body: `body ${id}`,
    created_at: '2026-12-01T12:00:00Z',
    edited_at: null,
    deleted_at: null,
    client_nonce: id,
    reply_to_message_id: null,
    thread_root_id: null,
    reactions: [{ value: '👍', count: 1, reacted: true }],
    ...extra,
  });
  const member = { isMember: true, isEditor: false, canEdit: false, isLoading: false };
  const ready = { rootId: 'a1', roomId: 'room', status: 'ready', refetch: vi.fn(), loadingOlder: false };
  beforeEach(() => {
    mocks.authenticated = true;
    mocks.memberExtra = { can_reply: false, blocked: true };
    mocks.messages = [wire('a1', 'viewer')];
  });

  it.each([
    ['a non-member', { ...member, isMember: false }],
    ['a member', member],
  ])('tells %s they can’t post, and offers nothing else', (_who, access) => {
    mocks.access = access;
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    expect(screen.queryByText(SPACE_CHAT_COPY.joining)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText('body a1')).toBeInTheDocument();
    expect(screen.queryByTestId('space-chat-message-actions')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '👍 1' })).toBeDisabled();
  });

  it('does not wait on the member sync', () => {
    mocks.access = member;
    render(<SpaceChatPanel spaceId={SPACE} />);
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(mocks.refetchRooms).not.toHaveBeenCalled();
  });

  it('shows an archived channel’s own line, in its threads too', () => {
    mocks.threaded = true;
    mocks.thread = ready;
    mocks.memberExtra = { can_reply: false, blocked: true, archived: true };
    render(<SpaceChatPanel spaceId={SPACE} openMessageId="a1" onOpenThread={vi.fn()} />);
    expect(screen.getAllByText(SPACE_CHAT_COPY.archived)).toHaveLength(2);
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('says so in an open thread too', () => {
    mocks.threaded = true;
    mocks.thread = ready;
    render(<SpaceChatPanel spaceId={SPACE} openMessageId="a1" onOpenThread={vi.fn()} />);
    expect(screen.getAllByText(NOTICE)).toHaveLength(2);
    expect(joinButton()).not.toBeInTheDocument();
  });

  it.each(['ready', 'unsupported'])('says so in a call’s chat that is %s', status => {
    mocks.thread = { ...ready, status };
    render(<SpaceChatPanel spaceId={SPACE} callId="call" />);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    expect(screen.queryByText(SPACE_CHAT_COPY.callReadOnly, { exact: false })).not.toBeInTheDocument();
  });

  it('keeps refused text through the block, and gives it back without the old error', async () => {
    mocks.canPost = true;
    mocks.memberExtra = { can_reply: true };
    mocks.send.mockRejectedValue(new GeoChatRequestError('blocked', 'chat_blocked', 403));
    const { rerender } = render(<SpaceChatPanel spaceId={SPACE} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'my words' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.send }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent(NOTICE);
    expect(screen.getByRole('textbox')).toHaveValue('my words');

    mocks.canPost = false;
    mocks.memberExtra = { can_reply: false, blocked: true };
    rerender(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByText(NOTICE)).toBeInTheDocument();

    mocks.canPost = true;
    mocks.memberExtra = { can_reply: true, blocked: false };
    rerender(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByRole('textbox')).toHaveValue('my words');
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it('keeps an open edit’s text, which can no longer be saved', () => {
    mocks.canPost = true;
    mocks.memberExtra = { can_reply: true };
    const { rerender } = render(<SpaceChatPanel spaceId={SPACE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
    fireEvent.change(screen.getByLabelText('Edit message'), { target: { value: 'reworded' } });
    mocks.canPost = false;
    mocks.memberExtra = { can_reply: false, blocked: true };
    rerender(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByLabelText('Edit message')).toHaveValue('reworded');
    expect(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.save })).toBeDisabled();
  });

  it('closes an open delete question', () => {
    mocks.canPost = true;
    mocks.memberExtra = { can_reply: true };
    const { rerender } = render(<SpaceChatPanel spaceId={SPACE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete message' }));
    expect(screen.getByText(SPACE_CHAT_VIEW_COPY.confirmDelete)).toBeInTheDocument();
    mocks.canPost = false;
    mocks.memberExtra = { can_reply: false, blocked: true };
    rerender(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.queryByText(SPACE_CHAT_VIEW_COPY.confirmDelete)).not.toBeInTheDocument();
  });
});

describe('SpaceChatPanel delete', () => {
  const chatMessage = (id: string, author: string) => ({
    id,
    room_id: 'room',
    room_kind: 'member',
    author_id: author,
    client_nonce: id,
    reply_to_message_id: null,
    body: `message ${id}`,
    attachment_ids: [],
    created_at: '2026-11-02T12:00:00Z',
    edited_at: null,
    deleted_at: null,
    reactions: [],
  });
  const deleteButtons = () => screen.queryAllByRole('button', { name: 'Delete message' });

  beforeEach(() => {
    mocks.authenticated = true;
    mocks.messages = [
      chatMessage('0195000000007000800000000000000a', 'viewer'),
      chatMessage('0195000000007000800000000000000b', 'other'),
    ];
  });

  it('offers no Delete to a former member who can no longer post', () => {
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(deleteButtons()).toHaveLength(0);
  });

  it('offers Delete on the viewer’s own messages when they can post', () => {
    mocks.canPost = true;
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(deleteButtons()).toHaveLength(1);
  });

  // GEO-3818: geo-chat moves author ids from the user id to the person id, after the web ships.
  it('knows the viewer’s own message by user id (older geo-chat) or person id (newer)', () => {
    mocks.canPost = true;
    mocks.personId = 'person';
    mocks.messages = [
      chatMessage('0195000000007000800000000000000a', 'viewer'),
      chatMessage('0195000000007000800000000000000c', 'person'),
      chatMessage('0195000000007000800000000000000b', 'other'),
    ];
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(deleteButtons()).toHaveLength(2);
  });

  it('offers Delete on everyone’s messages to a moderator', () => {
    mocks.canPost = true;
    mocks.canModerate = true;
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(deleteButtons()).toHaveLength(2);
  });
});

describe('SpaceChatPanel header and arrivals', () => {
  const chatMessage = (id: string, author: string) => ({
    id,
    room_id: 'room',
    room_kind: 'member',
    author_id: author,
    client_nonce: id,
    reply_to_message_id: null,
    body: `message ${id}`,
    attachment_ids: [],
    created_at: '2026-11-02T12:00:00Z',
    edited_at: null,
    deleted_at: null,
    reactions: [],
  });

  it('heads the chat with its access line, or the line it is given', () => {
    const { rerender } = render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByRole('heading', { name: SPACE_CHAT_COPY.title })).toBeInTheDocument();
    expect(screen.getByText(SPACE_CHAT_COPY.access)).toBeInTheDocument();
    rerender(<SpaceChatPanel spaceId={SPACE} subtitle="Also here" />);
    expect(screen.getByText('Also here')).toBeInTheDocument();
    expect(screen.queryByText(SPACE_CHAT_COPY.access)).not.toBeInTheDocument();
  });

  it('reports someone else’s new message, not the first load or the viewer’s own', () => {
    mocks.authenticated = true;
    const onArrival = vi.fn();
    mocks.messages = [chatMessage('a1', 'other')];
    const { rerender } = render(<SpaceChatPanel spaceId={SPACE} onArrival={onArrival} />);
    expect(onArrival).not.toHaveBeenCalled();

    mocks.messages = [chatMessage('a2', 'viewer'), ...mocks.messages];
    rerender(<SpaceChatPanel spaceId={SPACE} onArrival={onArrival} />);
    expect(onArrival).not.toHaveBeenCalled();

    mocks.messages = [chatMessage('a3', 'other'), ...mocks.messages];
    rerender(<SpaceChatPanel spaceId={SPACE} onArrival={onArrival} />);
    expect(onArrival).toHaveBeenCalledTimes(1);

    // The viewer's own send under their person id is not an arrival either.
    mocks.personId = 'person';
    mocks.messages = [chatMessage('a4', 'person'), ...mocks.messages];
    rerender(<SpaceChatPanel spaceId={SPACE} onArrival={onArrival} />);
    expect(onArrival).toHaveBeenCalledTimes(1);

    // An older page leaves the newest in place.
    mocks.messages = [...mocks.messages, chatMessage('a0', 'other')];
    rerender(<SpaceChatPanel spaceId={SPACE} onArrival={onArrival} />);
    expect(onArrival).toHaveBeenCalledTimes(1);
  });
});

describe('SpaceChatPanel while geo-chat sets the account up', () => {
  it('shows the messages and the setting-up line, with no Log in, Join or error', () => {
    mocks.authenticated = true;
    mocks.settingUp = true;
    mocks.messages = [
      {
        id: '0195000000007000800000000000000c',
        room_id: 'room',
        room_kind: 'member',
        author_id: 'other',
        client_nonce: 'c',
        reply_to_message_id: null,
        body: 'already here',
        attachment_ids: [],
        created_at: '2026-11-02T12:00:00Z',
        edited_at: null,
        deleted_at: null,
        reactions: [],
      },
    ];
    render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByText('already here')).toBeInTheDocument();
    expect(screen.getByText(SPACE_CHAT_COPY.settingUp)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPACE_CHAT_VIEW_COPY.logIn })).not.toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    expect(screen.queryByText(SPACE_CHAT_VIEW_COPY.failed)).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete message' })).not.toBeInTheDocument();
  });

  it('gives the composer back once the account is ready', () => {
    mocks.authenticated = true;
    mocks.canPost = true;
    mocks.settingUp = true;
    const { rerender } = render(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    mocks.settingUp = false;
    rerender(<SpaceChatPanel spaceId={SPACE} />);
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    expect(screen.queryByText(SPACE_CHAT_COPY.settingUp)).not.toBeInTheDocument();
  });
});

describe('SpaceChatPanel in a channel (GEO-3818)', () => {
  const channel = (overrides: Partial<SpaceChatRoom>): SpaceChatRoom => ({
    id: 'regulation',
    public_dao_space_id: 'p',
    space_id: SPACE,
    kind: 'channel',
    key: 'k',
    name: 'regulation',
    read_policy: 'everyone',
    post_policy: 'members_and_editors',
    can_post: true,
    can_reply: true,
    ...overrides,
  });

  it('says how to take part in a replies-only channel, with no message box', () => {
    mocks.authenticated = true;
    render(
      <SpaceChatPanel
        spaceId={SPACE}
        channel={channel({ post_policy: 'editors_only', can_post: false, can_reply: true })}
      />
    );
    expect(screen.getByText('Editors post in # regulation. Members can reply to a message.')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('shows an archived channel read-only', () => {
    mocks.authenticated = true;
    render(<SpaceChatPanel spaceId={SPACE} channel={channel({ archived: true })} />);
    expect(screen.getByText(SPACE_CHAT_COPY.archived)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('names the channel when it is empty', () => {
    mocks.authenticated = true;
    render(<SpaceChatPanel spaceId={SPACE} channel={channel({})} />);
    expect(screen.getByText('No messages in #regulation yet. Say hello.')).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'Message #regulation');
  });

  it('counts down after a slow-mode refusal and holds the send', async () => {
    mocks.authenticated = true;
    mocks.send.mockRejectedValue(new GeoChatRequestError('slow', 'slow_mode', 429, 7_000));
    render(<SpaceChatPanel spaceId={SPACE} channel={channel({ slow_mode: true })} />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'again' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.send }));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Slow mode is on. You can send again in 7s.');
    expect(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.send })).toBeDisabled();
  });

  it('asks a signed-out reader only to log in where everyone signed in posts', () => {
    render(
      <SpaceChatPanel spaceId={SPACE} channel={channel({ post_policy: 'everyone_signed_in', can_post: false })} />
    );
    expect(screen.getByText(SPACE_CHAT_COPY.signedOutAnyone)).toBeInTheDocument();
  });
});

describe('SpaceChatPanel in a call, where #general has channel rules (GEO-3818)', () => {
  const editorsPost = { name: 'general', post_policy: 'editors_only', can_post: false, can_reply: true };

  it('gives a member the replies-only line as the Chat tab does', () => {
    mocks.authenticated = true;
    mocks.access = { isMember: true, isEditor: false, canEdit: false, isLoading: false };
    mocks.memberExtra = editorsPost;
    render(<SpaceChatPanel spaceId={SPACE} roomId="room" />);
    expect(screen.getByText('Editors post in # general. Members can reply to a message.')).toBeInTheDocument();
    expect(joinButton()).not.toBeInTheDocument();
    expect(screen.queryByText(SPACE_CHAT_COPY.joining)).not.toBeInTheDocument();
    // In-call copy stays its own.
    expect(screen.queryByText('No messages in #general yet. Say hello.')).not.toBeInTheDocument();
  });

  it('counts down in slow mode as the Chat tab does', async () => {
    mocks.authenticated = true;
    mocks.canPost = true;
    mocks.memberExtra = { name: 'general', slow_mode: true };
    mocks.send.mockRejectedValue(new GeoChatRequestError('slow', 'slow_mode', 429, 5_000));
    render(<SpaceChatPanel spaceId={SPACE} roomId="room" />);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'again' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.send }));
    });
    expect(screen.getByRole('status')).toHaveTextContent('Slow mode is on. You can send again in 5s.');
  });

  it('keeps today’s behaviour on a geo-chat without channels, which sends no channel fields', () => {
    mocks.authenticated = true;
    render(<SpaceChatPanel spaceId={SPACE} roomId="room" />);
    expect(screen.queryByText('Editors post in # general. Members can reply to a message.')).not.toBeInTheDocument();
    expect(joinButton()).toBeInTheDocument();
  });
});

describe('SpaceChatPanel header faces', () => {
  const person = (id: string) => ({ id, name: id, avatarUrl: null, avatarSeed: id, profileLink: null });
  it('fills a quiet channel’s faces from the space’s people, up to four, authors first', () => {
    mocks.messages = [
      { id: 'm1', author_id: 'a', body: 'hi', created_at: '2026-12-01T12:00:00Z', edited_at: null, deleted_at: null },
    ];
    render(<SpaceChatPanel spaceId={SPACE} fillPeople={['a', 'b', 'c', 'd', 'e'].map(person)} />);
    expect(screen.getByTestId('space-chat-header-people').querySelectorAll('li')).toHaveLength(4);
  });
});

describe('SpaceChatPanel threads and calls (GEO-3885)', () => {
  const wire = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    author_id: 'them',
    body: `body ${id}`,
    created_at: '2026-12-01T12:00:00Z',
    edited_at: null,
    deleted_at: null,
    client_nonce: id,
    reply_to_message_id: null,
    thread_root_id: null,
    ...extra,
  });
  const reply = (id: string) => wire(id, { reply_to_message_id: 'a1', thread_root_id: 'a1' });
  const thread = {
    root_message_id: 'a1',
    call_id: null,
    reply_count: 2,
    last_reply_at: null,
    recent_replier_ids: ['p'],
    version: 2,
  };
  const ready = { rootId: 'a1', roomId: 'room', status: 'ready', refetch: vi.fn(), loadingOlder: false };
  const channel = { id: 'room', space_id: SPACE, kind: 'member', can_post: true } as unknown as SpaceChatRoom;
  const onOpenThread = vi.fn();
  beforeEach(() => {
    mocks.authenticated = true;
    mocks.canPost = true;
    mocks.threaded = true;
    mocks.messages = [reply('a2'), wire('a1', { thread })];
    onOpenThread.mockReset();
  });
  const panel = (props: Record<string, unknown> = {}) =>
    render(<SpaceChatPanel spaceId={SPACE} channel={channel} onOpenThread={onOpenThread} {...props} />);

  it('lists roots with their reply line, and opens the thread from it and from Reply', () => {
    panel();
    expect(screen.queryByText('body a2')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('2 replies'));
    fireEvent.click(screen.getByRole('button', { name: 'Reply to message' }));
    expect(onOpenThread.mock.calls).toEqual([['a1'], ['a1']]);
  });

  it('shows the open thread with its own composer, which posts to it', async () => {
    mocks.thread = ready;
    panel({ openMessageId: 'a2' });
    expect(screen.getByText('body a2')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(SPACE_CHAT_COPY.replyInThread), { target: { value: 'hey' } });
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: SPACE_CHAT_VIEW_COPY.send }).at(-1)!);
    });
    expect(mocks.send).toHaveBeenCalledWith('hey', null, { kind: 'thread', rootId: 'a1' });
    fireEvent.click(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.closeThread }));
    expect(onOpenThread).toHaveBeenCalledWith(null);
  });

  it('pills the call’s host in its thread', () => {
    mocks.thread = ready;
    mocks.messages = [reply('a2'), wire('a1', { author_id: 'viewer', thread, call: { call_id: 'c', name: 'Weekly' } })];
    mocks.calls = { calls: [{ call_id: 'c', hosts: [{ profile_space_id: 's2' }], started_by: null }] };
    const them = { id: 'them', name: 'Them', avatarUrl: null, avatarSeed: 'them', profileLink: null };
    // Matched on the personal space id, not the avatar seed.
    mocks.people = new Map([['them', them]]);
    const { unmount } = panel({ openMessageId: 'a2' });
    expect(screen.queryByText(SPACE_CHAT_VIEW_COPY.host)).not.toBeInTheDocument();
    unmount();
    mocks.people = new Map([['them', { ...them, spaceId: 's2' }]]);
    panel({ openMessageId: 'a2' });
    expect(screen.getByText(SPACE_CHAT_VIEW_COPY.host)).toBeInTheDocument();
  });

  it('lists only a call thread’s replies, under the call’s name and state', () => {
    mocks.thread = ready;
    mocks.messages = [
      reply('a2'),
      wire('a1', {
        author_id: 'viewer',
        thread,
        call: { call_id: 'c', name: 'Weekly', status: 'live', starts_at: '' },
      }),
    ];
    panel({ openMessageId: 'a2' });
    expect(screen.getAllByTestId('call-card')).toHaveLength(1);
    expect(screen.getByText(/Weekly · live/)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(SPACE_CHAT_COPY.replyInCallThread)).toBeInTheDocument();
  });

  it('draws a flat list, with no thread, from a geo-chat without them', () => {
    mocks.threaded = undefined;
    mocks.thread = { ...ready, rootId: null, status: 'unsupported' };
    panel({ openMessageId: 'a2' });
    expect(screen.getByText('body a2')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPACE_CHAT_VIEW_COPY.closeThread })).not.toBeInTheDocument();
  });

  it('lets a signed-out reader open a thread, without offering Reply', () => {
    mocks.authenticated = false;
    panel();
    expect(screen.queryByRole('button', { name: 'Reply to message' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('2 replies'));
    expect(onOpenThread).toHaveBeenCalledWith('a1');
  });

  it('moves a link that names the wrong channel', () => {
    const onThreadRoom = vi.fn();
    mocks.thread = { ...ready, roomId: 'other' };
    panel({ openMessageId: 'a2', onThreadRoom });
    expect(onThreadRoom).toHaveBeenCalledWith('other');
  });

  it('draws a call message as its card, without author, edit or delete', () => {
    mocks.canModerate = true;
    mocks.messages = [wire('a1', { author_id: 'viewer', thread, call: { call_id: 'c', name: 'Weekly' } })];
    panel({ channel: { ...channel, can_moderate: true } });
    expect(screen.getByTestId('call-card')).toHaveTextContent('Weekly2 replies');
    expect(screen.queryByRole('button', { name: 'Edit message' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete message' })).not.toBeInTheDocument();
  });

  it('shows only the call’s messages on a call page, and posts to the call', async () => {
    mocks.thread = ready;
    mocks.messages = [reply('a2'), wire('a1'), wire('a0')];
    render(<SpaceChatPanel spaceId={SPACE} callId="c" />);
    expect(screen.getByText('body a2')).toBeInTheDocument();
    expect(screen.queryByText('body a0')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '# general' })).toHaveAttribute('href', `/space/${SPACE}/chat?message=a1`);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'hey' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SPACE_CHAT_VIEW_COPY.send }));
    });
    expect(mocks.send).toHaveBeenCalledWith('hey', null, { kind: 'call', callId: 'c' });
  });

  it('marks a call’s chat read with its newest reply only while shown', () => {
    mocks.thread = ready;
    mocks.messages = [reply('a2'), wire('a1'), wire('a0')];
    render(<SpaceChatPanel spaceId={SPACE} callId="c" />);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('a1', 'a2', true);
    cleanup();
    render(<SpaceChatPanel spaceId={SPACE} callId="c" shown={false} />);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('a1', 'a2', false);
    cleanup();
    mocks.thread = { ...ready, status: 'loading' };
    render(<SpaceChatPanel spaceId={SPACE} callId="c" />);
    expect(mocks.markThreadRead).toHaveBeenLastCalledWith('a1', null, true);
  });

  it('offers no composer on a call page whose server has no call chat', () => {
    mocks.threaded = undefined;
    mocks.thread = { ...ready, rootId: null, status: 'unsupported' };
    render(<SpaceChatPanel spaceId={SPACE} callId="c" />);
    expect(screen.getByText('body a2')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  describe('marks the channel read only while its list is on screen', () => {
    let width = 1400;
    const listeners = new Set<() => void>();
    const resize = (next: number) => {
      width = next;
      act(() => listeners.forEach(listener => listener()));
    };
    const showing = () => mocks.markRead.mock.lastCall![2];
    beforeEach(() => {
      mocks.markRead.mockReset();
      mocks.thread = ready;
      vi.stubGlobal('matchMedia', (query: string) => ({
        get matches() {
          return width <= Number(/max-width: (\d+)px/.exec(query)![1]);
        },
        addEventListener: (_: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
      }));
    });
    afterEach(() => {
      cleanup();
      vi.unstubAllGlobals();
      listeners.clear();
    });

    it('not under a thread on a phone', () => {
      width = 390;
      panel({ openMessageId: 'a2' });
      expect(showing()).toBe(false);
    });

    it('on a phone with no thread open, and beside one on a desktop', () => {
      width = 390;
      panel();
      expect(showing()).toBe(true);
      cleanup();
      width = 1400;
      panel({ openMessageId: 'a2' });
      expect(showing()).toBe(true);
    });

    it('follows a resize across 1024 with a thread open', () => {
      width = 1024;
      panel({ openMessageId: 'a2' });
      expect(showing()).toBe(true);
      resize(1023);
      expect(showing()).toBe(false);
      resize(1024);
      expect(showing()).toBe(true);
    });

    it('again once the thread closes', () => {
      width = 390;
      const { rerender } = panel({ openMessageId: 'a2' });
      rerender(<SpaceChatPanel spaceId={SPACE} channel={channel} onOpenThread={onOpenThread} />);
      expect(showing()).toBe(true);
    });

    it('not on a hidden tab, at any width', () => {
      width = 1400;
      panel({ shown: false });
      expect(showing()).toBe(false);
    });
  });

  describe('arrivals in a call’s chat, which starts empty', () => {
    const onArrival = vi.fn();
    const call = (props: Record<string, unknown> = {}) => (
      <SpaceChatPanel spaceId={SPACE} callId="c" onArrival={onArrival} {...props} />
    );
    const show = (status: string, messages: unknown[] = [], rootId: string | null = null) => {
      mocks.thread = { ...ready, status, rootId };
      mocks.messages = messages;
    };
    const mine = (id: string) => ({ ...reply(id), author_id: 'viewer' });
    beforeEach(() => onArrival.mockReset());

    it('reports the first message, from someone else, after an empty load', () => {
      show('ready');
      const { rerender } = render(call());
      show('ready', [reply('a2'), wire('a1')], 'a1');
      rerender(call());
      expect(onArrival).toHaveBeenCalledTimes(1);
    });

    it('does not report the viewer’s own first message', () => {
      show('ready');
      const { rerender } = render(call());
      show('ready', [mine('a2'), wire('a1')], 'a1');
      rerender(call());
      expect(onArrival).not.toHaveBeenCalled();
    });

    it.each(['loading', 'error', 'gone'])('takes what is there when a %s chat loads as its first load', status => {
      show(status);
      const { rerender } = render(call());
      show(status, [reply('a2'), wire('a1')], 'a1');
      rerender(call());
      show('ready', [reply('a2'), wire('a1')], 'a1');
      rerender(call());
      expect(onArrival).not.toHaveBeenCalled();
      show('ready', [reply('a3'), reply('a2'), wire('a1')], 'a1');
      rerender(call());
      expect(onArrival).toHaveBeenCalledTimes(1);
    });

    it('starts over for another call, and when the server has no call chat', () => {
      show('ready', [reply('a2'), wire('a1')], 'a1');
      const { rerender } = render(call());
      show('ready', [reply('a9'), wire('a1')], 'a1');
      rerender(call({ callId: 'd' }));
      expect(onArrival).not.toHaveBeenCalled();
      mocks.threaded = undefined;
      show('unsupported', [wire('b1'), reply('a9')]);
      rerender(call({ callId: 'd' }));
      expect(onArrival).not.toHaveBeenCalled();
    });

    it('does not report an older message left newest', () => {
      show('ready', [reply('a3'), reply('a2'), wire('a1')], 'a1');
      const { rerender } = render(call());
      show('ready', [reply('a2'), wire('a1')], 'a1');
      rerender(call());
      expect(onArrival).not.toHaveBeenCalled();
    });
  });
});

describe('callThreadState', () => {
  it('reads live, cancelled, else the date', () => {
    expect(callThreadState({ status: 'live', starts_at: '' })).toBe('live');
    expect(callThreadState({ status: 'cancelled', starts_at: '' })).toBe('cancelled');
    expect(callThreadState({ status: 'ended', starts_at: '2026-10-14T16:00:00Z' })).toMatch(/^Wed, Oct 14$/);
    expect(callThreadState({ status: 'ended', starts_at: '' })).toBeNull();
  });
});
