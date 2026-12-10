import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SpaceChatRoom } from '~/core/space-chat/api';
import { SpaceChatNavigationProvider, embeddedSpaceChatPaths, pushEmbeddedChat } from '~/core/space-chat/navigation';

import { SPACE_CHANNELS_COPY, SpaceChannels } from './space-channels';

const SPACE = '0243bd171b651379954685365870e6a6';

const mocks = vi.hoisted(() => ({
  search: '',
  channel: undefined as string | undefined,
  replace: vi.fn(),
  push: vi.fn(),
  revoked: false,
  readmit: vi.fn(),
  listedAt: 1,
  rooms: [] as SpaceChatRoom[],
  canManage: false,
  channelsEnabled: true,
  panel: vi.fn(),
  callsFlag: false,
  series: undefined as unknown,
}));

vi.mock('next/navigation', () => ({
  useParams: () => (mocks.channel ? { id: SPACE, channel: mocks.channel } : { id: SPACE }),
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('~/core/debates/debate-gateway', () => ({
  useDebateGatewayScope: () => undefined,
  useSpaceChatRoomRevoked: () => ({ revoked: mocks.revoked, readmit: mocks.readmit }),
}));
vi.mock('~/core/debates/hooks', () => ({ useGeoChatAuth: () => ({ ready: true, authenticated: true }) }));
vi.mock('~/core/debates/use-current-geo-chat-user-id', () => ({ useCurrentGeoChatUserId: () => 'viewer' }));
vi.mock('~/core/space-chat/people', () => ({ useSpaceChatParticipants: () => [] }));
vi.mock('~/core/space-chat/hooks', () => ({
  useChatViewer: () => ({ userId: 'viewer', personId: null }),
  useSpaceChatRooms: () => ({
    data: {
      supported: true,
      rooms: mocks.rooms,
      channelsEnabled: mocks.channelsEnabled,
      canManageChannels: mocks.canManage,
    },
    isSuccess: true,
    isFetching: false,
    isError: false,
    dataUpdatedAt: mocks.listedAt,
    refetch: vi.fn(),
  }),
}));
vi.mock('./space-chat-panel', () => ({
  SPACE_CHAT_COPY: { unavailable: 'Chat isn’t available for this space.' },
  SpaceChatPanel: (props: { channel: SpaceChatRoom; subtitle: string; actions: React.ReactNode }) => {
    mocks.panel(props);
    return (
      <div data-testid="panel">
        {props.channel.name} · {props.subtitle}
        {props.actions}
      </div>
    );
  },
}));
vi.mock('~/core/state/feature-flags', () => ({
  useFeatureFlag: (flag: string) => flag === 'spaceCalls' && mocks.callsFlag,
}));
vi.mock('~/core/space-calls/hooks', () => ({
  useSpaceCalls: (_space: string, enabled: boolean) => ({ data: enabled ? { series: mocks.series } : undefined }),
}));
vi.mock('./channel-settings-dialog', () => ({ ChannelSettingsDialog: () => null }));
// The real menu needs the sync engine; this keeps its trigger, open state and link-or-button items.
vi.mock('~/design-system/menu', () => ({
  Menu: (props: {
    trigger: React.ReactNode;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    children: React.ReactNode;
  }) => (
    <>
      <span onClick={() => props.onOpenChange(!props.open)}>{props.trigger}</span>
      {props.open ? <div role="menu">{props.children}</div> : null}
    </>
  ),
  MenuItem: ({ href, onClick, children }: { href?: string; onClick?: () => void; children: React.ReactNode }) =>
    href ? (
      <a role="menuitem" href={href} onClick={onClick}>
        {children}
      </a>
    ) : (
      <button role="menuitem" type="button" onClick={onClick}>
        {children}
      </button>
    ),
}));
vi.mock('./channel-people-dialog', () => ({ ChannelPeopleDialog: () => null }));

function room(overrides: Partial<SpaceChatRoom>): SpaceChatRoom {
  return {
    id: overrides.name ?? 'r',
    public_dao_space_id: 'p',
    space_id: SPACE,
    kind: 'channel',
    key: 'k',
    read_policy: 'everyone',
    post_policy: 'members_and_editors',
    ...overrides,
  };
}

const GENERAL = room({ name: 'general', kind: 'member', position: 0, unread_count: 3 });
const EDITORS = room({ name: 'editors', kind: 'editor', position: 1, read_policy: 'editors_only' });
const MARKETS = room({ name: 'markets', position: 2, unread_count: 120 });
const OLD = room({ name: 'old', position: 3, archived: true });

beforeEach(() => {
  mocks.callsFlag = false;
  mocks.series = undefined;
  mocks.channel = undefined;
  mocks.revoked = false;
  mocks.readmit.mockReset();
  mocks.listedAt = 1;
  mocks.rooms = [GENERAL, EDITORS, MARKETS, OLD];
  mocks.canManage = false;
  mocks.channelsEnabled = true;
  mocks.replace.mockReset();
  mocks.panel.mockReset();
});
afterEach(cleanup);

const list = () => screen.getByRole('navigation', { name: SPACE_CHANNELS_COPY.channels });

describe('SpaceChannels', () => {
  it('lists live channels in order with locks and unread badges, and opens #general by default', () => {
    render(<SpaceChannels spaceId={SPACE} />);
    const links = within(list()).getAllByRole('link');
    expect(links.map(link => link.textContent)).toEqual(['# general', '# editors', '# markets99+']);
    expect(links[0]).toHaveAttribute('aria-current', 'page');
    expect(links[0]).toHaveAttribute('href', `/space/${SPACE}/chat`);
    expect(links[2]).toHaveAttribute('href', `/space/${SPACE}/chat/markets`);
    expect(screen.getByTestId('panel')).toHaveTextContent('general · Everyone can read. Members can post.');
    expect(within(list()).queryByRole('button', { name: SPACE_CHANNELS_COPY.newChannel })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SPACE_CHANNELS_COPY.settings })).not.toBeInTheDocument();
  });

  it('names the recurring series under #general and in its line, with calls on', () => {
    mocks.callsFlag = true;
    mocks.series = [
      { series_id: 'a', name: 'Community Call', one_off: false },
      { series_id: 'b', name: 'Launch party', one_off: true },
    ];
    render(<SpaceChannels spaceId={SPACE} />);
    expect(within(list()).getByTestId('channel-series')).toHaveTextContent('Community Call');
    expect(within(list()).getAllByTestId('channel-series')).toHaveLength(1);
    expect(screen.getByTestId('panel')).toHaveTextContent(
      'general · Everyone can read. Members can post. Community Call posts here.'
    );
  });

  it('names no series with calls off', () => {
    mocks.series = [{ series_id: 'a', name: 'Community Call', one_off: false }];
    render(<SpaceChannels spaceId={SPACE} />);
    expect(screen.queryByTestId('channel-series')).not.toBeInTheDocument();
    expect(screen.getByTestId('panel')).not.toHaveTextContent('posts here');
  });

  it('shows #general and #editors alone while geo-chat has channels switched off', () => {
    mocks.channelsEnabled = false;
    mocks.canManage = true;
    mocks.rooms = [GENERAL, EDITORS];
    render(<SpaceChannels spaceId={SPACE} />);
    const links = within(list()).getAllByRole('link');
    expect(links.map(link => link.textContent?.replace(/\d+$/, ''))).toEqual(['# general', '# editors']);
    expect(screen.getByTestId('panel')).toHaveTextContent('general');
    expect(within(list()).queryByRole('button', { name: SPACE_CHANNELS_COPY.newChannel })).not.toBeInTheDocument();
  });

  it('gives editors New channel and Settings', () => {
    mocks.canManage = true;
    render(<SpaceChannels spaceId={SPACE} />);
    expect(within(list()).getByRole('button', { name: SPACE_CHANNELS_COPY.newChannel })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: SPACE_CHANNELS_COPY.settings })).toBeInTheDocument();
  });

  it('opens an archived channel from its link, read-only, without listing it', () => {
    mocks.channel = 'old';
    render(<SpaceChannels spaceId={SPACE} />);
    expect(mocks.panel).toHaveBeenLastCalledWith(expect.objectContaining({ channel: OLD }));
    expect(within(list()).queryByText('# old')).not.toBeInTheDocument();
  });

  it.each(['%', '%E0%A4%A', '100%'])('shows no channel for %s in the route, without throwing', channel => {
    mocks.channel = channel;
    render(<SpaceChannels spaceId={SPACE} />);
    expect(screen.getByText(SPACE_CHANNELS_COPY.notFound(channel.toLowerCase()))).toBeInTheDocument();
  });

  it('says so for a channel that is not there', () => {
    mocks.channel = 'nope';
    render(<SpaceChannels spaceId={SPACE} />);
    expect(screen.getByText(SPACE_CHANNELS_COPY.notFound('nope'))).toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('stays and subscribes again when a revoked channel is still in the next list read', () => {
    mocks.channel = 'markets';
    const { rerender } = render(<SpaceChannels spaceId={SPACE} />);
    mocks.revoked = true;
    rerender(<SpaceChannels spaceId={SPACE} />);
    expect(mocks.replace).not.toHaveBeenCalled();
    mocks.listedAt = Date.now() + 1;
    rerender(<SpaceChannels spaceId={SPACE} />);
    expect(mocks.readmit).toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('goes to #general with a notice when a revoked channel is gone from the next list read', () => {
    mocks.channel = 'markets';
    const { rerender } = render(<SpaceChannels spaceId={SPACE} />);
    mocks.revoked = true;
    mocks.rooms = [GENERAL];
    mocks.listedAt = Date.now() + 1;
    rerender(<SpaceChannels spaceId={SPACE} />);
    expect(mocks.readmit).not.toHaveBeenCalled();
    expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE}/chat`);
    expect(screen.getByRole('status')).toHaveTextContent(SPACE_CHANNELS_COPY.lostAccess('markets'));
  });

  it('goes to #general with a notice once the open channel drops out of the list', () => {
    mocks.channel = 'markets';
    const { rerender } = render(<SpaceChannels spaceId={SPACE} />);
    mocks.rooms = [GENERAL];
    rerender(<SpaceChannels spaceId={SPACE} />);
    expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE}/chat`);
  });

  it('follows the open channel to its new name', () => {
    mocks.channel = 'markets';
    const { rerender } = render(<SpaceChannels spaceId={SPACE} />);
    mocks.rooms = [GENERAL, { ...MARKETS, name: 'prices' }];
    rerender(<SpaceChannels spaceId={SPACE} />);
    expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE}/chat/prices`);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  describe('opening and closing a thread', () => {
    const MESSAGE = '01950000000070008000000000000010';
    const openThread = () => mocks.panel.mock.lastCall![0].onOpenThread as (id: string | null) => void;
    let pushState: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      mocks.push.mockReset();
      mocks.search = '';
      window.history.replaceState(null, '', `/space/${SPACE}/chat`);
      pushState = vi.spyOn(window.history, 'pushState');
    });
    afterEach(() => {
      pushState.mockRestore();
      mocks.search = '';
      window.history.replaceState(null, '', '/');
    });

    it('changes the URL without the router, one history entry each', () => {
      render(<SpaceChannels spaceId={SPACE} />);
      openThread()(MESSAGE);
      expect(window.location.pathname + window.location.search).toBe(`/space/${SPACE}/chat?message=${MESSAGE}`);
      openThread()(null);
      expect(window.location.pathname + window.location.search).toBe(`/space/${SPACE}/chat`);
      expect(pushState).toHaveBeenCalledTimes(2);
      expect(mocks.push).not.toHaveBeenCalled();
      expect(mocks.replace).not.toHaveBeenCalled();
    });

    it('stays in the open channel', () => {
      mocks.channel = 'markets';
      window.history.replaceState(null, '', `/space/${SPACE}/chat/markets`);
      render(<SpaceChannels spaceId={SPACE} />);
      openThread()(MESSAGE);
      expect(window.location.pathname).toBe(`/space/${SPACE}/chat/markets`);
    });

    it('adds no entry for the thread already open', () => {
      window.history.replaceState(null, '', `/space/${SPACE}/chat?message=${MESSAGE}`);
      render(<SpaceChannels spaceId={SPACE} />);
      openThread()(MESSAGE);
      expect(pushState).not.toHaveBeenCalled();
    });

    it('leaves a message in another channel to the router', () => {
      mocks.search = `message=${MESSAGE}`;
      render(<SpaceChannels spaceId={SPACE} />);
      (mocks.panel.mock.lastCall![0].onThreadRoom as (id: string) => void)(MARKETS.id);
      expect(mocks.replace).toHaveBeenCalledWith(`/space/${SPACE}/chat/markets?message=${MESSAGE}`);
      expect(pushState).not.toHaveBeenCalled();
    });
  });
});

/** The phone channel menu lives in the panel's title; the panel is mocked, so render the title. */
async function openPhoneMenu(user: ReturnType<typeof userEvent.setup>, wrap: (ui: React.ReactNode) => React.ReactNode) {
  const { title } = mocks.panel.mock.lastCall![0] as { title: React.ReactNode };
  render(wrap(<div data-testid="title">{title}</div>));
  await user.click(
    within(screen.getByTestId('title')).getByRole('button', { name: `${SPACE_CHANNELS_COPY.channels}: # general` })
  );
}

describe('SpaceChannels embedded in a space app', () => {
  const APP = '/space/50c40aa5b7284f6ebcc3c643deaa30f2';
  const embedded = (ui: React.ReactNode) => (
    <SpaceChatNavigationProvider paths={embeddedSpaceChatPaths(APP, 'chat')}>{ui}</SpaceChatNavigationProvider>
  );
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });
  afterEach(() => {
    mocks.search = '';
  });

  it('reads the channel from the query and links channels on the app page', () => {
    mocks.search = 'tab=chat&channel=markets';
    render(embedded(<SpaceChannels spaceId={SPACE} />));
    const links = within(list()).getAllByRole('link');
    expect(links[0]).toHaveAttribute('href', `${APP}?tab=chat`);
    expect(links[2]).toHaveAttribute('href', `${APP}?tab=chat&channel=markets`);
    expect(links[2]).toHaveAttribute('aria-current', 'page');
  });

  it('moves between channels with the history API, not the router', () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    render(embedded(<SpaceChannels spaceId={SPACE} />));
    within(list()).getAllByRole('link')[2]!.click();
    expect(pushState).toHaveBeenCalledWith(
      expect.objectContaining({ spaceChatDepth: 1 }),
      '',
      `${APP}?tab=chat&channel=markets`
    );
    expect(mocks.push).not.toHaveBeenCalled();
    pushState.mockRestore();
  });

  it('adds no history entry for the channel already open', () => {
    mocks.search = 'tab=chat&channel=markets';
    window.history.replaceState({ spaceChatDepth: 1 }, '', `${APP}?tab=chat&channel=markets`);
    const pushState = vi.spyOn(window.history, 'pushState');
    render(embedded(<SpaceChannels spaceId={SPACE} />));
    within(list()).getAllByRole('link')[2]!.click();
    expect(pushState).not.toHaveBeenCalled();
    expect(window.history.state).toEqual({ spaceChatDepth: 1 });
    within(list()).getAllByRole('link')[0]!.click();
    expect(pushState).toHaveBeenCalledWith({ spaceChatDepth: 2 }, '', `${APP}?tab=chat`);
    pushState.mockRestore();
  });

  it('treats a reordered or differently encoded current URL as the channel already open', () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    window.history.replaceState({ spaceChatDepth: 1 }, '', `${APP}?channel=markets&tab=chat`);
    pushEmbeddedChat(`${APP}?tab=chat&channel=markets`);
    window.history.replaceState({ spaceChatDepth: 1 }, '', `${APP}?tab=chat&campaign=a+b`);
    pushEmbeddedChat(`${APP}?campaign=a%20b&tab=chat`);
    expect(pushState).not.toHaveBeenCalled();
    pushEmbeddedChat(`${APP}?tab=chat&campaign=a%20c`);
    expect(pushState).toHaveBeenCalledTimes(1);
    pushState.mockRestore();
  });

  it('adds no history entry for the channel already open from the phone menu', async () => {
    mocks.search = 'tab=chat&channel=markets';
    window.history.replaceState({ spaceChatDepth: 1 }, '', `${APP}?tab=chat&channel=markets`);
    const user = userEvent.setup();
    const pushState = vi.spyOn(window.history, 'pushState');
    render(embedded(<SpaceChannels spaceId={SPACE} />));
    const { title } = mocks.panel.mock.lastCall![0] as { title: React.ReactNode };
    render(embedded(<div data-testid="title">{title}</div>));
    await user.click(
      within(screen.getByTestId('title')).getByRole('button', { name: `${SPACE_CHANNELS_COPY.channels}: # markets` })
    );
    await user.click(await screen.findByRole('menuitem', { name: /# markets/ }));
    expect(pushState).not.toHaveBeenCalled();
    pushState.mockRestore();
  });

  it('moves between channels from the phone channel menu on the app page', async () => {
    const user = userEvent.setup();
    const pushState = vi.spyOn(window.history, 'pushState');
    render(embedded(<SpaceChannels spaceId={SPACE} />));
    await openPhoneMenu(user, embedded);
    const item = await screen.findByRole('menuitem', { name: /# markets/ });
    expect(item.tagName).toBe('BUTTON');
    await user.click(item);
    expect(pushState).toHaveBeenCalledWith(
      expect.objectContaining({ spaceChatDepth: 1 }),
      '',
      `${APP}?tab=chat&channel=markets`
    );
    expect(mocks.push).not.toHaveBeenCalled();
    expect(screen.queryByRole('menuitem', { name: /# markets/ })).not.toBeInTheDocument();
    pushState.mockRestore();
  });

  it('keeps the phone channel menu as links on the route', async () => {
    const user = userEvent.setup();
    render(<SpaceChannels spaceId={SPACE} />);
    await openPhoneMenu(user, ui => ui);
    const item = await screen.findByRole('menuitem', { name: /# markets/ });
    expect(item).toHaveAttribute('href', `/space/${SPACE}/chat/markets`);
  });

  it('sends a channel that drops out of the list back to #general on the app page', () => {
    mocks.search = 'tab=chat&channel=markets';
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const { rerender } = render(embedded(<SpaceChannels spaceId={SPACE} />));
    mocks.rooms = [GENERAL];
    mocks.listedAt = Date.now() + 1;
    rerender(embedded(<SpaceChannels spaceId={SPACE} />));
    expect(replaceState).toHaveBeenCalledWith(expect.objectContaining({ spaceChatDepth: 0 }), '', `${APP}?tab=chat`);
    expect(mocks.replace).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });
});
