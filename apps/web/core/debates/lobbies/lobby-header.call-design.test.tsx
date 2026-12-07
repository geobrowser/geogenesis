import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { LobbyHeader } from './lobby-header';
import type { LobbyPageView } from './lobby-view';
import { RoomCapabilitiesProvider } from './room-capabilities';

const mocks = vi.hoisted(() => ({ flag: false }));
vi.mock('~/core/state/feature-flags', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/state/feature-flags')>()),
  useFeatureFlag: (id: string) => (id === 'spaceCalls' ? mocks.flag : false),
}));
vi.mock('~/core/analytics', () => ({ capture: vi.fn(), analyticsContextRevision: () => 0 }));
vi.mock('./hooks', () => ({
  useEndDebateLobby: () => ({}),
  useUpdateDebateLobby: () => ({ mutate: vi.fn(), error: null, isPending: false }),
}));
vi.mock('./lobby-moderation', () => ({ LobbyHostLists: () => null }));

const SPACE = 'a'.repeat(32);
const member = (n: number, role: string) => ({
  user_id: `u${n}`,
  display_name: `Person ${n}`,
  profile_space_id: `${n}`.padStart(32, '0'),
  avatar_cid: null,
  role,
  acting_host: false,
});
const lobby = (recording: object | null = { status: 'off', started_at: null }) =>
  ({
    lobby_id: '11111111111141118111111111111111',
    name: 'Weekly',
    starts_at: '2026-10-21T16:00:00Z',
    members: [member(1, 'host'), member(2, 'speaker'), member(3, 'listener'), member(4, 'listener')],
    access: { status: 'admitted' },
    viewer: { kind: 'guest', role: null, hosting: false },
    call: {
      space_id: SPACE,
      space_name: 'Crypto',
      entity_id: null,
      series: { series_id: 'b'.repeat(32), name: 'Community Call', one_off: false },
      recording,
    },
  }) as unknown as LobbyPageView;

const header = (view: LobbyPageView) =>
  render(
    <RoomCapabilitiesProvider purpose={{ purpose: 'call', spaceId: SPACE, exitHref: `/space/${SPACE}/calls` }}>
      <LobbyHeader lobby={view} phone={false} availability={null} />
    </RoomCapabilitiesProvider>
  );

afterEach(() => {
  cleanup();
  mocks.flag = false;
});

describe('LobbyHeader for a space call (GEO-3885)', () => {
  it('links space, Calls and series, dates the call and counts the stage, behind spaceCalls', () => {
    mocks.flag = true;
    header(lobby());
    const crumbs = screen.getByTestId('call-header-crumbs');
    expect([...crumbs.querySelectorAll('a')].map(a => a.textContent)).toEqual(['Crypto', 'Calls', 'Community Call']);
    expect(crumbs).toHaveTextContent(/Oct 21$/);
    expect(screen.getByText(/Hosted by Person 1 · .* · Wednesday, Oct 21 · \d+:00 [AP]M/)).toBeInTheDocument();
    expect(screen.getByText(/2 on stage/)).toBeInTheDocument();
  });

  it('times a running recording in a chip', () => {
    mocks.flag = true;
    header(lobby({ status: 'recording', started_at: new Date(Date.now() - 65_000).toISOString() }));
    expect(screen.getByTestId('call-recording-clock')).toHaveTextContent(/Recording · 1:0[56]/);
  });

  it('keeps the plain breadcrumb, meta and pill with the flag off', () => {
    header(lobby());
    expect(screen.queryByTestId('call-header-crumbs')).not.toBeInTheDocument();
    expect(screen.getByText('Crypto / Calls')).toBeInTheDocument();
    expect(screen.queryByText(/on stage/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Oct 21/)).not.toBeInTheDocument();
  });
});
