import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { type DebateClaimSummary, GeoChatRequestError } from '../api';
import { AgendaClaimFilterContext } from '../todays-claims/agenda-claim-filter';
import { agendaFilterFixture } from '../todays-claims/debate-agenda-fixtures';
import { LobbyBeforeOpenContext } from './lobby-before-open';
import {
  LobbyClaimHostActions,
  LobbyExploreHighlights,
  LobbyRoomClaimsWithHighlights,
  LobbyRoomVote,
  MOVE_ERROR_MS,
  lobbyClaimEntry,
  lobbyHighlightAddErrorMessage,
  lobbyHighlightErrorMessage,
} from './lobby-highlights';
import type { LobbyHighlightsState } from './lobby-highlights-state';
import type { LobbyRoomClaim } from './lobby-room-claims-list';
import type { LobbyPageView } from './lobby-view';

type MutateOptions = { onSuccess?: () => void; onError?: (error: unknown) => void };

const mocks = vi.hoisted(() => ({
  state: undefined as LobbyHighlightsState | undefined,
  roomClaim: undefined as unknown,
  setHighlight: vi.fn(),
  addHighlight: vi.fn(),
  /** The add mutation's settled error, as react-query holds it after a refused add. */
  addError: null as unknown,
  moveHighlight: vi.fn(),
  sortable: null as null | {
    ids: string[];
    onMove: (move: { claimId: string; after: string | null }) => void;
    onDragStart?: () => void;
    onDragDone?: () => void;
  },
  startVote: vi.fn(),
  endVote: vi.fn(),
  hint: vi.fn(),
  roomListProps: null as null | {
    excludeClaimIds?: ReadonlySet<string>;
    renderMenu?: (entry: LobbyRoomClaim) => React.ReactNode;
  },
}));

const mutation = (mutate: ReturnType<typeof vi.fn>) => ({
  mutate,
  reset: vi.fn(),
  isPending: false,
  isError: false,
  error: null,
});

vi.mock('./lobby-highlights-hooks', () => ({
  useLobbyHighlights: () => ({ data: mocks.state }),
  useSetLobbyHighlight: () => mutation(mocks.setHighlight),
  useAddLobbyHighlight: () => ({ ...mutation(vi.fn()), mutateAsync: mocks.addHighlight, error: mocks.addError }),
  useMoveLobbyHighlight: () => ({ ...mutation(vi.fn()), mutateAsync: mocks.moveHighlight }),
  useStartLobbyRoomVote: () => mutation(mocks.startVote),
  useEndLobbyRoomVote: () => mutation(mocks.endVote),
  useRoomVoteHint: (...args: unknown[]) => mocks.hint(...args),
}));

vi.mock('./lobby-room-claims-hooks', () => ({
  useDebateLobbyClaims: () => ({ data: { claims: [] } }),
}));

vi.mock('./lobby-explore-claims-hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('./lobby-explore-claims-hooks')>()),
  useLobbyExploreRoomClaims: () => new Map(),
}));

const roomClaim = (id: string): DebateClaimSummary => ({
  id,
  space_id: 'space',
  claim_entity_id: `entity-${id}`,
  claim: `Claim ${id}`,
  description: null,
});

vi.mock('./lobby-room-claims', () => ({
  LobbyClaimRequest: () => null,
  lobbyRoomClaimFrom: vi.fn(),
  LobbyRoomClaims: (props: {
    excludeClaimIds?: ReadonlySet<string>;
    renderMenu?: (entry: LobbyRoomClaim) => React.ReactNode;
  }) => {
    mocks.roomListProps = props;
    return (
      <div data-testid="room-list">
        {props.renderMenu?.({ claim: mocks.roomClaim as DebateClaimSummary } as LobbyRoomClaim)}
      </div>
    );
  },
}));

vi.mock('./lobby-room-claims-list', () => ({
  LobbyRoomClaimsList: ({
    claims,
    renderHeader,
    renderMenu,
    container,
    wrapRow,
  }: {
    claims: LobbyRoomClaim[];
    renderHeader?: (entry: LobbyRoomClaim) => React.ReactNode;
    renderMenu?: (entry: LobbyRoomClaim) => React.ReactNode;
    container?: (rows: React.ReactNode) => React.ReactNode;
    wrapRow?: (entry: LobbyRoomClaim, row: React.ReactNode) => React.ReactNode;
  }) => {
    const rows = claims.map(entry => {
      const row = (
        <li key={entry.claim.id} data-testid={`card-${entry.claim.id}`}>
          {renderHeader?.(entry)}
          <span>{entry.claim.claim}</span>
          {renderMenu?.(entry)}
        </li>
      );
      return wrapRow ? <React.Fragment key={entry.claim.id}>{wrapRow(entry, row)}</React.Fragment> : row;
    });
    return <ul>{container ? container(rows) : rows}</ul>;
  },
}));

// The drag itself is dnd-kit's (its own test covers the anchors); here, what a drop does.
vi.mock('./lobby-highlights-sortable', () => ({
  SortableHighlights: (props: {
    ids: string[];
    onMove: (move: { claimId: string; after: string | null }) => void;
    onDragStart?: () => void;
    onDragDone?: () => void;
    children: React.ReactNode;
  }) => {
    mocks.sortable = props;
    return <div data-testid="sortable-highlights">{props.children}</div>;
  },
  SortableHighlightRow: ({ id, children }: { id: string; children: React.ReactNode }) => (
    <div data-sortable-row={id}>{children}</div>
  ),
}));

vi.mock('~/design-system/menu', () => ({
  Menu: ({
    trigger,
    open,
    onOpenChange,
    children,
  }: {
    trigger: React.ReactNode;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    children: React.ReactNode;
  }) => (
    <div>
      <span onClick={() => onOpenChange(!open)}>{trigger}</span>
      {open ? children : null}
    </div>
  ),
}));

const priya = { user_id: 'u2', profile_space_id: 'p2', display_name: 'Priya', avatar_cid: null };
const adam = { user_id: 'u1', profile_space_id: 'p1', display_name: 'Adam', avatar_cid: null };

function stateWith({ vote = true }: { vote?: boolean } = {}): LobbyHighlightsState {
  return {
    lobby_id: 'lobby',
    as_of: '2026-10-07T12:00:00Z',
    highlights: [
      { claim: roomClaim('h1'), highlighted_by: priya, highlighted_at: '2026-10-07T12:00:00Z' },
      { claim: roomClaim('v'), highlighted_by: adam, highlighted_at: '2026-10-07T11:00:00Z' },
    ],
    room_vote: vote
      ? {
          vote_id: 'vote-1',
          claim: roomClaim('v'),
          started_by: adam,
          started_at: '2026-10-07T12:00:00Z',
          tally: { agree: 2, disagree: 1, eligible: 5 },
        }
      : null,
    viewer: { room_vote_position: null, vote_id: vote ? 'vote-1' : null },
  };
}

const lobby = (hosting: boolean) =>
  ({ lobby_id: 'lobby', viewer: { kind: 'member', hosting, connected: true } }) as unknown as LobbyPageView;

beforeEach(() => {
  mocks.state = stateWith();
  mocks.roomClaim = roomClaim('r1');
  mocks.roomListProps = null;
  mocks.sortable = null;
  mocks.addError = null;
  for (const fn of [
    mocks.setHighlight,
    mocks.addHighlight,
    mocks.moveHighlight,
    mocks.startVote,
    mocks.endVote,
    mocks.hint,
  ]) {
    fn.mockReset();
  }
});

afterEach(cleanup);

describe('LobbyRoomClaimsWithHighlights', () => {
  it('shows highlights first with who highlighted them, and drops them from the list below', () => {
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(false)} />);

    const highlighted = screen.getByTestId('lobby-highlighted-claims');
    expect(within(highlighted).getByText('Highlighted by Priya')).toBeTruthy();
    // The voted claim is in the vote card, not repeated here.
    expect(within(highlighted).queryByTestId('card-v')).toBeNull();
    expect([...(mocks.roomListProps?.excludeClaimIds ?? [])].sort()).toEqual(['h1', 'v']);
  });

  it('gives non-hosts no host controls', () => {
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(false)} />);
    expect(screen.queryByRole('button', { name: 'Claim options' })).toBeNull();
    expect(mocks.roomListProps?.renderMenu).toBeUndefined();
  });

  it('lets a host highlight a room claim and remove a highlight', () => {
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);

    const [onHighlight, onRoomClaim] = screen.getAllByRole('button', { name: 'Claim options' });
    fireEvent.click(onRoomClaim!);
    fireEvent.click(screen.getByRole('button', { name: 'Highlight at the top for everyone' }));
    expect(mocks.setHighlight).toHaveBeenCalledWith({ claimId: 'r1', highlighted: true }, expect.anything());

    fireEvent.click(onHighlight!);
    fireEvent.click(screen.getByRole('button', { name: 'Remove highlight' }));
    expect(mocks.setHighlight).toHaveBeenCalledWith({ claimId: 'h1', highlighted: false }, expect.anything());
  });

  it('asks before replacing a running vote', () => {
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Claim options' })[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the room to vote' }));
    expect(mocks.startVote).not.toHaveBeenCalled();
    expect(screen.getByText('End the vote on “Claim v” and start this one?')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'End and start' }));
    expect(mocks.startVote).toHaveBeenCalledWith({ claimId: 'r1', replace: true }, expect.anything());
  });

  it('starts a vote at once when none runs, and asks when another host started one meanwhile', () => {
    mocks.state = stateWith({ vote: false });
    mocks.startVote.mockImplementation((_variables: unknown, options: MutateOptions) =>
      options.onError?.(
        new GeoChatRequestError('running', 'lobby_room_vote_running', 409, null, {
          vote_id: 'vote-2',
          debate_claim_id: 'h1',
        })
      )
    );
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);

    // Highlights h1 and v, then the room claim.
    fireEvent.click(screen.getAllByRole('button', { name: 'Claim options' }).at(-1)!);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the room to vote' }));
    expect(mocks.startVote).toHaveBeenCalledWith({ claimId: 'r1', replace: false }, expect.anything());
    expect(screen.getByText('End the vote on “Claim h1” and start this one?')).toBeTruthy();
  });
});

describe('LobbyRoomVote', () => {
  it('shows the vote, who started it and the room tally to everyone', () => {
    render(<LobbyRoomVote lobby={lobby(false)} />);

    expect(screen.getByText('Room vote · started by Adam')).toBeTruthy();
    expect(screen.getByTestId('card-v')).toBeTruthy();
    expect(screen.getByText('2 of 3 in the room agree')).toBeTruthy();
    expect(screen.getByText('3 of 5 voted')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'End vote' })).toBeNull();
    expect(mocks.hint).toHaveBeenCalledWith('lobby', mocks.state?.room_vote, true);
  });

  it('lets a host end the vote', () => {
    render(<LobbyRoomVote lobby={lobby(true)} />);
    fireEvent.click(screen.getByRole('button', { name: 'End vote' }));
    expect(mocks.endVote).toHaveBeenCalledWith('vote-1');
  });

  it('shows nothing without a running vote', () => {
    mocks.state = stateWith({ vote: false });
    render(<LobbyRoomVote lobby={lobby(true)} />);
    expect(screen.queryByTestId('lobby-room-vote')).toBeNull();
  });

  it('says when nobody has voted yet', () => {
    mocks.state = stateWith();
    mocks.state.room_vote!.tally = { agree: 0, disagree: 0, eligible: 4 };
    render(<LobbyRoomVote lobby={lobby(false)} />);
    expect(screen.getByText('Nobody has voted yet')).toBeTruthy();
    expect(screen.getByText('0 of 4 voted')).toBeTruthy();
  });
});

/**
 * GEO-3995. Highlights and the room vote never narrow to the agenda: a host can bring in any claim,
 * and everyone in the lobby sees it, the agendas loaded or not.
 */
describe('in an agenda-only lobby', () => {
  const inLobby = (filter: ReturnType<typeof agendaFilterFixture>, children: React.ReactNode) =>
    render(<AgendaClaimFilterContext.Provider value={filter}>{children}</AgendaClaimFilterContext.Provider>);

  it('draws a highlight no agenda lists, and keeps it out of the list below', () => {
    mocks.state = stateWith({ vote: false });
    inLobby(agendaFilterFixture({ ids: ['entity-elsewhere'] }), <LobbyRoomClaimsWithHighlights lobby={lobby(false)} />);
    expect(within(screen.getByTestId('lobby-highlighted-claims')).getByTestId('card-h1')).toBeTruthy();
    expect([...(mocks.roomListProps?.excludeClaimIds ?? [])].sort()).toEqual(['h1', 'v']);
  });

  it('draws the highlights while the agendas load, or after they fail', () => {
    mocks.state = stateWith({ vote: false });
    inLobby(
      agendaFilterFixture({ ids: ['entity-h1'], pending: true }),
      <LobbyRoomClaimsWithHighlights lobby={lobby(false)} />
    );
    expect(screen.getByTestId('lobby-highlighted-claims')).toBeTruthy();

    cleanup();
    inLobby(agendaFilterFixture({ error: new Error('down') }), <LobbyRoomClaimsWithHighlights lobby={lobby(false)} />);
    expect(screen.getByTestId('lobby-highlighted-claims')).toBeTruthy();
  });

  it('draws and hints a vote on a claim no agenda lists', () => {
    inLobby(agendaFilterFixture({ ids: ['entity-h1'] }), <LobbyRoomVote lobby={lobby(false)} />);
    expect(screen.getByTestId('lobby-room-vote')).toBeTruthy();
    expect(mocks.hint).toHaveBeenCalledWith('lobby', expect.objectContaining({ vote_id: 'vote-1' }), true);
  });
});

describe('lobbyClaimEntry', () => {
  it('draws a claim nobody in the room holds with empty sides and the viewer’s known side', () => {
    const entry = lobbyClaimEntry(roomClaim('x'), undefined, false);
    expect(entry.readiness.viewer_response).toEqual({ position: false, position_label: 'Disagree' });
    expect(entry.positions.map(side => [side.position, side.total_count])).toEqual([
      [true, 0],
      [false, 1],
    ]);
    expect(lobbyClaimEntry(roomClaim('x'), undefined).readiness.viewer_response).toBeNull();
  });
});

describe('lobbyHighlightErrorMessage', () => {
  it('names the safety cap without its number', () => {
    expect(
      lobbyHighlightErrorMessage(new GeoChatRequestError('full', 'lobby_highlight_limit', 409, null, { limit: 50 }))
    ).toBe('You’ve added the most claims a lobby can hold. Remove one first.');
    // An older geo-chat pod's cap is 10: the copy names no number, so it reads right there too.
    expect(
      lobbyHighlightErrorMessage(new GeoChatRequestError('full', 'lobby_highlight_limit', 409, null, { limit: 10 }))
    ).toBe('You’ve added the most claims a lobby can hold. Remove one first.');
  });

  it('asks for another try on an add a geo-chat without the POST route refused', () => {
    // Before #408 the route has GET only: axum answers 405 (or 404) with no body, so no code.
    for (const status of [404, 405]) {
      expect(lobbyHighlightAddErrorMessage(new GeoChatRequestError(`${status}`, null, status, null))).toBe(
        'Couldn’t add this claim. Try again.'
      );
    }
    // Coded refusals keep their own copy.
    expect(lobbyHighlightAddErrorMessage(new GeoChatRequestError('gone', 'lobby_not_found', 404, null))).toBe(
      'This lobby no longer exists.'
    );
  });

  it('asks for another try only when the graph read failed', () => {
    const error = (code: string, status: number) => new GeoChatRequestError(code, code, status, null);
    expect(lobbyHighlightErrorMessage(error('claim_lookup_failed', 503))).toBe('Couldn’t add this claim. Try again.');
    for (const code of ['claim_not_found', 'claim_not_in_space', 'claim_not_supported', 'topic_not_highlightable']) {
      expect(lobbyHighlightErrorMessage(error(code, 400))).toBe('This claim can’t be highlighted.');
    }
  });
});

/** GEO-3995. A card geo-chat has no claim row for: the host adds it by graph id. */
describe('LobbyClaimHostActions on a claim with no row', () => {
  const unrowed: DebateClaimSummary = {
    id: 'entity-x',
    space_id: 'space',
    claim_entity_id: 'entity-x',
    claim: 'Claim x',
    description: null,
  };
  const added = { claim: { ...unrowed, id: 'row-x' }, highlighted_by: priya, highlighted_at: '2026-10-07T12:01:00Z' };

  it('highlights it by graph id, never by the entity id as a row', async () => {
    mocks.addHighlight.mockResolvedValue({ debate_claim_id: 'row-x' });
    render(<LobbyClaimHostActions lobbyId="lobby" claim={unrowed} state={stateWith({ vote: false })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Highlight at the top for everyone' }));
    expect(mocks.addHighlight).toHaveBeenCalledWith({ spaceId: 'space', claimEntityId: 'entity-x' });
    expect(mocks.setHighlight).not.toHaveBeenCalled();
  });

  it('adds it, then asks the room to vote on the row the add named', async () => {
    mocks.addHighlight.mockResolvedValue({ debate_claim_id: 'row-x' });
    render(<LobbyClaimHostActions lobbyId="lobby" claim={unrowed} state={stateWith({ vote: false })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the room to vote' }));
    await waitFor(() =>
      expect(mocks.startVote).toHaveBeenCalledWith({ claimId: 'row-x', replace: false }, expect.anything())
    );
    expect(mocks.addHighlight).toHaveBeenCalledTimes(1);
  });

  it('asks for another try when a geo-chat without the add route refused it', () => {
    // Before #408 the route has no POST: 405 (or 404) with no body, so no code.
    mocks.addError = new GeoChatRequestError('405', null, 405, null);
    render(<LobbyClaimHostActions lobbyId="lobby" claim={unrowed} state={stateWith({ vote: false })} />);
    expect(screen.getByText('Couldn’t add this claim. Try again.')).toBeTruthy();
  });

  it('starts no vote when the add is refused', async () => {
    mocks.addHighlight.mockRejectedValue(new GeoChatRequestError('full', 'lobby_highlight_limit', 409, null));
    render(<LobbyClaimHostActions lobbyId="lobby" claim={unrowed} state={stateWith({ vote: false })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the room to vote' }));
    await waitFor(() => expect(mocks.addHighlight).toHaveBeenCalled());
    await Promise.resolve();
    expect(mocks.startVote).not.toHaveBeenCalled();
  });

  it('knows it once added, by graph id, and removes and votes on the highlight’s row', () => {
    const state = stateWith({ vote: false });
    state.highlights = [added, ...state.highlights];
    render(<LobbyClaimHostActions lobbyId="lobby" claim={unrowed} state={state} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ask the room to vote' }));
    expect(mocks.startVote).toHaveBeenCalledWith({ claimId: 'row-x', replace: false }, expect.anything());

    fireEvent.click(screen.getByRole('button', { name: 'Remove highlight' }));
    expect(mocks.setHighlight).toHaveBeenCalledWith({ claimId: 'row-x', highlighted: false }, expect.anything());
    expect(mocks.addHighlight).not.toHaveBeenCalled();
  });

  it('offers no second vote on the claim the room is voting on, matched by graph id', () => {
    const state = stateWith({ vote: true });
    state.room_vote!.claim = added.claim;
    render(<LobbyClaimHostActions lobbyId="lobby" claim={unrowed} state={state} />);
    expect(screen.queryByRole('button', { name: 'Ask the room to vote' })).toBeNull();
  });
});

/** GEO-4010. A host in before it opens sets up highlights; geo-chat refuses a room vote until then. */
describe('LobbyClaimHostActions before the lobby opens', () => {
  it('offers highlighting but no room vote, and the vote once it opens', () => {
    const actions = (beforeOpen: string | null) => (
      <LobbyBeforeOpenContext.Provider value={beforeOpen}>
        <LobbyClaimHostActions lobbyId="lobby" claim={roomClaim('c1')} state={stateWith({ vote: false })} />
      </LobbyBeforeOpenContext.Provider>
    );
    const { rerender } = render(actions('2026-10-07T13:00:00Z'));
    expect(screen.getByRole('button', { name: 'Highlight at the top for everyone' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask the room to vote' })).toBeNull();

    rerender(actions(null));
    expect(screen.getByRole('button', { name: 'Ask the room to vote' })).toBeTruthy();
  });
});

/** GEO-3995. The highlights above Explore, for everyone, collapsed past five. */
describe('LobbyExploreHighlights', () => {
  const many = (count: number): LobbyHighlightsState => ({
    ...stateWith({ vote: false }),
    highlights: Array.from({ length: count }, (_, index) => ({
      claim: roomClaim(`c${index}`),
      highlighted_by: priya,
      highlighted_at: '2026-10-07T12:00:00Z',
      position: index,
    })),
  });

  it('shows the first five in host order, then all of them on "Show all N"', () => {
    mocks.state = many(7);
    render(<LobbyExploreHighlights lobby={lobby(false)} />);
    const cards = () => screen.getAllByTestId(/^card-c/).map(card => card.dataset.testid);
    expect(cards()).toEqual(['card-c0', 'card-c1', 'card-c2', 'card-c3', 'card-c4']);

    fireEvent.click(screen.getByRole('button', { name: 'Show all 7' }));
    expect(cards()).toHaveLength(7);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  });

  it('has no "Show all" at five or fewer, and nothing at all with no highlights', () => {
    mocks.state = many(5);
    render(<LobbyExploreHighlights lobby={lobby(false)} />);
    expect(screen.getAllByTestId(/^card-c/)).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();

    cleanup();
    mocks.state = many(0);
    render(<LobbyExploreHighlights lobby={lobby(false)} />);
    expect(screen.queryByTestId('lobby-explore-highlights')).toBeNull();
  });

  it('gives hosts the claim menu and others none', () => {
    mocks.state = many(2);
    render(<LobbyExploreHighlights lobby={lobby(true)} />);
    expect(screen.getAllByRole('button', { name: 'Claim options' })).toHaveLength(2);
    cleanup();
    render(<LobbyExploreHighlights lobby={lobby(false)} />);
    expect(screen.queryByRole('button', { name: 'Claim options' })).toBeNull();
  });
});

/** GEO-3995. Hosts reorder "In this room"'s highlights by dragging; everyone sees geo-chat's order. */
describe('reordering highlights', () => {
  const ordered = (ids: string[], asOf = '2026-10-07T12:00:00Z'): LobbyHighlightsState => ({
    ...stateWith({ vote: false }),
    as_of: asOf,
    highlights: ids.map((id, index) => ({
      claim: roomClaim(id),
      highlighted_by: priya,
      highlighted_at: '2026-10-07T12:00:00Z',
      position: index,
    })),
  });
  const shownOrder = () =>
    within(screen.getByTestId('lobby-highlighted-claims'))
      .getAllByTestId(/^card-/)
      .map(card => card.dataset.testid!.slice('card-'.length));
  const deferred = () => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };

  /** The sortable list loads on demand (GEO-3995: dnd-kit only for hosts); wait for it to draw. */
  const sortableLoaded = () => waitFor(() => expect(mocks.sortable).not.toBeNull());

  it('makes the rows sortable for hosts only, and only with two or more', async () => {
    mocks.state = ordered(['a', 'b', 'c']);
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await sortableLoaded();
    expect(mocks.sortable?.ids).toEqual(['a', 'b', 'c']);
    expect(document.querySelectorAll('[data-sortable-row]')).toHaveLength(3);

    cleanup();
    mocks.sortable = null;
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(false)} />);
    expect(mocks.sortable).toBeNull();
    expect(document.querySelectorAll('[data-sortable-row]')).toHaveLength(0);

    cleanup();
    mocks.state = ordered(['a']);
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    expect(mocks.sortable).toBeNull();
  });

  it('sends a drop as an anchored move and holds the new order over a stale state until geo-chat answers', async () => {
    const answer = deferred();
    mocks.moveHighlight.mockReturnValue(answer.promise);
    mocks.state = ordered(['a', 'b', 'c']);
    const { rerender } = render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await sortableLoaded();

    act(() => mocks.sortable!.onMove({ claimId: 'c', after: 'a' }));
    expect(mocks.moveHighlight).toHaveBeenCalledWith({ claimId: 'c', after: 'a' });
    expect(shownOrder()).toEqual(['a', 'c', 'b']);

    // A tally tick in the old order, newer than anything the page had, lands before the answer.
    mocks.state = ordered(['a', 'b', 'c'], '2026-10-07T12:00:05Z');
    rerender(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    expect(shownOrder()).toEqual(['a', 'c', 'b']);

    // The answer is stored before the move lets go, so the order never flips back in between.
    mocks.state = ordered(['a', 'c', 'b'], '2026-10-07T12:00:06Z');
    rerender(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await act(async () => answer.resolve(mocks.state));
    expect(shownOrder()).toEqual(['a', 'c', 'b']);
  });

  it('lets go of the move when geo-chat answers with a state no newer than it had', async () => {
    // A geo-chat from before #408 ignores `after` and answers the unchanged state, same `as_of`.
    const answer = deferred();
    mocks.moveHighlight.mockReturnValue(answer.promise);
    mocks.state = ordered(['a', 'b', 'c']);
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await sortableLoaded();

    act(() => mocks.sortable!.onMove({ claimId: 'c', after: null }));
    expect(shownOrder()).toEqual(['c', 'a', 'b']);
    await act(async () => answer.resolve(ordered(['a', 'b', 'c'])));
    expect(shownOrder()).toEqual(['a', 'b', 'c']);
  });

  it('puts the order back and says so when geo-chat refuses the move', async () => {
    mocks.moveHighlight.mockRejectedValue(
      new GeoChatRequestError('gone', 'lobby_highlight_anchor_not_found', 409, null)
    );
    mocks.state = ordered(['a', 'b', 'c']);
    render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await sortableLoaded();

    await act(async () => mocks.sortable!.onMove({ claimId: 'c', after: null }));
    expect(shownOrder()).toEqual(['a', 'b', 'c']);
    expect(screen.getByText('That didn’t work. Try again.')).toBeTruthy();
  });

  it('lets a refused move’s error go after a few seconds instead of keeping it until the next drag', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mocks.moveHighlight.mockRejectedValue(
        new GeoChatRequestError('gone', 'lobby_highlight_anchor_not_found', 409, null)
      );
      mocks.state = ordered(['a', 'b', 'c']);
      render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
      await sortableLoaded();

      await act(async () => mocks.sortable!.onMove({ claimId: 'c', after: null }));
      expect(screen.getByText('That didn’t work. Try again.')).toBeTruthy();
      act(() => vi.advanceTimersByTime(MOVE_ERROR_MS));
      expect(screen.queryByText('That didn’t work. Try again.')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the rows still while a drag is on, whatever arrives', async () => {
    mocks.state = ordered(['a', 'b', 'c']);
    const { rerender } = render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await sortableLoaded();

    act(() => mocks.sortable!.onDragStart?.());
    mocks.state = ordered(['c', 'a', 'b'], '2026-10-07T12:00:05Z');
    rerender(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    expect(shownOrder()).toEqual(['a', 'b', 'c']);

    act(() => mocks.sortable!.onDragDone?.());
    expect(shownOrder()).toEqual(['c', 'a', 'b']);
  });

  it('sends no drop for a highlight another host removed during the drag', async () => {
    mocks.state = ordered(['a', 'b', 'c']);
    const { rerender } = render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await sortableLoaded();

    act(() => mocks.sortable!.onDragStart?.());
    mocks.state = ordered(['a', 'b'], '2026-10-07T12:00:05Z');
    rerender(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    // The PUT would add 'c' back; the drop is dropped instead.
    act(() => mocks.sortable!.onMove({ claimId: 'c', after: 'a' }));
    act(() => mocks.sortable!.onDragDone?.());
    expect(mocks.moveHighlight).not.toHaveBeenCalled();
    expect(shownOrder()).toEqual(['a', 'b']);
  });

  it('lets go of the held rows when hosting ends mid-drag', async () => {
    mocks.state = ordered(['a', 'b', 'c']);
    const { rerender } = render(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    await sortableLoaded();

    act(() => mocks.sortable!.onDragStart?.());
    // Demoted mid-drag: the drag unmounts with no drop or cancel.
    mocks.state = ordered(['c', 'a'], '2026-10-07T12:00:05Z');
    rerender(<LobbyRoomClaimsWithHighlights lobby={lobby(false)} />);
    expect(shownOrder()).toEqual(['c', 'a']);

    // Hosting back: the old snapshot is gone, not drawn again.
    rerender(<LobbyRoomClaimsWithHighlights lobby={lobby(true)} />);
    expect(shownOrder()).toEqual(['c', 'a']);
  });

  it('draws the Explore block in host order with no drag', () => {
    mocks.state = ordered(['c', 'a', 'b']);
    render(<LobbyExploreHighlights lobby={lobby(true)} />);
    expect(shownOrder()).toEqual(['c', 'a', 'b']);
    expect(mocks.sortable).toBeNull();
  });
});
