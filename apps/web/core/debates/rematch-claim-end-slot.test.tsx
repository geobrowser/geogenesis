import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateRematchClaim, DebateRematchSession } from './api';
import type { RematchPanelContext } from './rematch-panel-context';

const mocks = vi.hoisted(() => ({
  pathname: '/debate/room-1',
  data: { claims: [] as DebateRematchClaim[], excluded_claim_ids: [] as string[] },
  indexing: { status: 'idle', pending: undefined as undefined | { expectedResponse: 'positive' | 'negative' | null } },
  matchmaking: vi.fn(),
  spaces: { spacesById: new Map<string, { type: 'DAO' | 'PERSONAL' }>(), isLoading: false },
  restore: { mutate: vi.fn(), isPending: false, error: null as Error | null },
}));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));
vi.mock('~/core/hooks/use-spaces-by-ids', () => ({ useSpacesByIds: () => mocks.spaces }));
vi.mock('./hooks', () => ({
  useDebateRematchClaims: () => ({ data: mocks.data }),
  useRestoreRematchClaim: () => mocks.restore,
}));
vi.mock('~/core/hooks/use-entity-vote', () => ({ useEntityResponseIndexingSnapshot: () => mocks.indexing }));
vi.mock('~/core/claims/browse/use-claim-matchup', () => ({ useClaimMatchup: mocks.matchmaking }));

const { ClaimEndSlot } = await import('~/core/claims/browse/claim-end-slot');
const { useRegisterRematchPanelContext } = await import('./rematch-panel-context');
let context: RematchPanelContext;
function Picker() {
  useRegisterRematchPanelContext(context);
  return null;
}
function View({ picker = true, viewerPosition = true }: { picker?: boolean; viewerPosition?: boolean | null }) {
  return (
    <Provider>
      {picker && <Picker />}
      <ClaimEndSlot claimId="claim-1" spaceId="space-1" viewerPosition={viewerPosition} variant="block" />
    </Provider>
  );
}
beforeEach(() => {
  mocks.pathname = '/debate/room-1';
  mocks.spaces = { spacesById: new Map([['space-1', { type: 'DAO' }]]), isLoading: false };
  mocks.indexing = { status: 'idle', pending: undefined };
  mocks.matchmaking.mockReset().mockReturnValue({ match: null });
  mocks.restore = { mutate: vi.fn(), isPending: false, error: null };
  mocks.data = {
    claims: [
      {
        claim: { claim_entity_id: 'claim-1', space_id: 'space-1' },
        viewer_position: true,
        participants: [{ user_id: 'opponent', position: false }],
        recently_rejected: false,
      } as DebateRematchClaim,
    ],
    excluded_claim_ids: [],
  };
  context = {
    sessionId: 'session-1',
    session: {
      id: 'session-1',
      status: 'browsing',
      participants: [{ user_id: 'viewer' }, { user_id: 'opponent' }],
      recently_rejected_claim_ids: [],
      request: null,
    } as unknown as DebateRematchSession,
    currentUserId: 'viewer',
    opponentPresent: true,
    canPublishDebateIn: () => true,
    createRequest: { mutate: vi.fn(), isPending: false, error: null, variables: undefined },
  };
});
afterEach(cleanup);

describe('claim side panel in a debate-again session', () => {
  it.each([false, null])('trusts the confirmed session position over a stale graph position of %s', viewerPosition => {
    render(<View viewerPosition={viewerPosition} />);
    expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled();
    expect(screen.queryByText('Publishing your position…')).toBeNull();
  });
  it('does not resurrect a position withdrawn in the session from a stale graph vote', () => {
    mocks.data.claims[0]!.viewer_position = null;
    render(<View />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('honors a pending withdrawal before the session confirms it', () => {
    mocks.indexing.pending = { expectedResponse: null };
    render(<View />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it.each(['loading', 'missing', 'personal'] as const)(
    'withholds the request for a newly visited space that is %s',
    state => {
      mocks.spaces = {
        spacesById: new Map(
          state === 'missing' ? [] : [['space-1', { type: state === 'personal' ? 'PERSONAL' : 'DAO' }]]
        ),
        isLoading: state === 'loading',
      };
      const view = render(<View />);
      expect(screen.queryByRole('button')).toBeNull();
      mocks.spaces = {
        spacesById: new Map([['space-1', { type: 'DAO' }]]),
        isLoading: false,
      };
      view.rerender(<View />);
      expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled();
    }
  );
  it.each(['space-1', 'another-space'])(
    'associates a pending session request with its claim and space: %s',
    spaceId => {
      context.session!.status = 'request_pending';
      context.session!.request = {
        claim: { claim_entity_id: 'claim-1', space_id: spaceId },
      } as DebateRematchSession['request'];
      render(<View />);
      expect(
        screen.getByRole('button', { name: spaceId === 'space-1' ? 'Requesting…' : 'Request debate' })
      ).toBeDisabled();
    }
  );

  it('requests the claim through the current session from a sibling panel', () => {
    render(<View />);
    mocks.matchmaking.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Request debate' }));
    expect(context.createRequest.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ source_space_id: 'space-1', claim_id: 'claim-1' })
    );
    expect(mocks.matchmaking).not.toHaveBeenCalled();
  });
  it('does not offer a different opponent when the room opponent agrees', () => {
    mocks.data.claims[0]!.participants[0]!.position = true;
    render(<View />);
    expect(screen.queryByRole('button', { name: 'Request debate' })).toBeNull();
  });
  it('waits for the opponent to arrive and updates when they do', () => {
    context.opponentPresent = false;
    const view = render(<View />);
    expect(screen.getByRole('button', { name: 'Request debate' })).toBeDisabled();
    context = { ...context, opponentPresent: true };
    view.rerender(<View />);
    expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled();
  });
  it('waits for a changed position to be confirmed by the session', () => {
    mocks.data.claims[0]!.viewer_position = false;
    mocks.indexing.pending = { expectedResponse: 'positive' };
    render(<View />);
    expect(screen.getByRole('button', { name: 'Publishing your position…' })).toBeDisabled();
  });
  it.each(['deciding', 'ended', 'expired', 'converted'] as const)('removes the offer for a %s session', status => {
    context.session!.status = status;
    render(<View />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('does not request a claim in a different space', () => {
    mocks.data.claims[0]!.claim.space_id = 'another-space';
    render(<View />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('respects exclusions and recently rejected claims', () => {
    context.session!.recently_rejected_claim_ids = ['claim-1'];
    const view = render(<View />);
    expect(screen.getByRole('button', { name: 'Request debate' })).toBeDisabled();
    mocks.data.excluded_claim_ids = ['claim-1'];
    view.rerender(<View />);
    expect(screen.queryByRole('button')).toBeNull();
  });
  describe('making a recently rejected claim available again (GEO-4007)', () => {
    it('restores the claim as the session spells it', () => {
      // The session holds the id hyphenated; the panel's claim is the graph's bare hex.
      context.session!.recently_rejected_claim_ids = ['other', 'CLAIM-1'];
      render(<View />);
      expect(screen.getByRole('button', { name: 'Request debate' })).toBeDisabled();
      expect(screen.getByText(/Recently rejected/)).toBeInTheDocument();
      const button = screen.getByRole('button', { name: 'Make available' });
      expect(button).toHaveAttribute('data-geo-analytics-label', 'Debate rematch Make claim available');
      expect(button).toHaveAttribute('data-geo-analytics-intent', 'debate_rematch_action');
      fireEvent.click(button);
      expect(mocks.restore.mutate).toHaveBeenCalledWith({ sessionId: 'session-1', claimId: 'CLAIM-1' });
    });
    it('holds the button while a restore is in flight', () => {
      context.session!.recently_rejected_claim_ids = ['claim-1'];
      mocks.restore.isPending = true;
      render(<View />);
      const button = screen.getByRole('button', { name: 'Make available' });
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(mocks.restore.mutate).not.toHaveBeenCalled();
    });
    it('sends one restore for a double press that lands before the pending render', () => {
      context.session!.recently_rejected_claim_ids = ['claim-1'];
      render(<View />);
      const button = screen.getByRole('button', { name: 'Make available' });
      fireEvent.click(button);
      fireEvent.click(button);
      expect(mocks.restore.mutate).toHaveBeenCalledTimes(1);
    });
    it('can be pressed again once a refused restore settles', () => {
      context.session!.recently_rejected_claim_ids = ['claim-1'];
      const view = render(<View />);
      fireEvent.click(screen.getByRole('button', { name: 'Make available' }));
      mocks.restore = { ...mocks.restore, isPending: true };
      view.rerender(<View />);
      mocks.restore = { ...mocks.restore, isPending: false, error: new Error('The rematch is no longer open.') };
      view.rerender(<View />);
      fireEvent.click(screen.getByRole('button', { name: 'Make available' }));
      expect(mocks.restore.mutate).toHaveBeenCalledTimes(2);
    });
    it('is not offered while a request is pending', () => {
      context.session!.recently_rejected_claim_ids = ['claim-1'];
      context.session!.status = 'request_pending';
      render(<View />);
      expect(screen.getByText('Recently rejected')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Make available' })).toBeNull();
    });
    it('reads the session over a claim batch fetched before the restore', () => {
      mocks.data.claims[0]!.recently_rejected = true;
      render(<View />);
      expect(screen.queryByText(/Recently rejected/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled();
    });
    it('says why when geo-chat refuses the restore', () => {
      context.session!.recently_rejected_claim_ids = ['claim-1'];
      mocks.restore.error = new Error('The rematch is no longer open.');
      render(<View />);
      expect(screen.getByRole('alert')).toHaveTextContent('The rematch is no longer open.');
    });
    it('drops a refused restore once the claim is no longer rejected', () => {
      context.session!.recently_rejected_claim_ids = ['claim-1'];
      mocks.restore.error = new Error('The rematch is no longer open.');
      const view = render(<View />);
      expect(screen.getByRole('alert')).toBeInTheDocument();
      // The other participant made it available; the refusal no longer describes anything here.
      context.session!.recently_rejected_claim_ids = [];
      view.rerender(<View />);
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled();
    });
  });
  it('shares pending requests and reports failures on the originating claim', () => {
    context.createRequest.isPending = true;
    context.createRequest.variables = { source_space_id: 'space-1', claim_id: 'claim-1', format_id: 'format' };
    const view = render(<View />);
    expect(screen.getByRole('button', { name: 'Requesting…' })).toBeDisabled();
    context = {
      ...context,
      createRequest: { ...context.createRequest, isPending: false, error: new Error('Request failed') },
    };
    view.rerender(<View />);
    expect(screen.getByRole('alert')).toHaveTextContent('Request failed');
  });
  it('does not show a request error from the same claim in another space', () => {
    context.createRequest.error = new Error('Wrong space request');
    context.createRequest.variables = { source_space_id: 'another-space', claim_id: 'claim-1', format_id: 'format' };
    render(<View />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled();
  });

  it('clears the session when the picker unmounts', () => {
    const view = render(<View />);
    expect(screen.getByRole('button', { name: 'Request debate' })).toBeEnabled();
    view.rerender(<View picker={false} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(mocks.matchmaking).toHaveBeenCalled();
  });
  it('disables requests while the pair has a request pending on another claim', () => {
    context.session!.status = 'request_pending';
    render(<View />);
    expect(screen.getByRole('button', { name: 'Request debate' })).toBeDisabled();
  });

  it('does not offer claims that cannot be published in this space', () => {
    context.canPublishDebateIn = () => false;
    render(<View />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('does not guess an opponent before the viewer is identified', () => {
    context.currentUserId = null;
    render(<View />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('uses the replacement session when the room rejoins', () => {
    const view = render(<View />);
    const mutate = vi.fn();
    context = {
      ...context,
      sessionId: 'session-2',
      session: { ...context.session!, id: 'session-2' },
      createRequest: { ...context.createRequest, mutate },
    };
    view.rerender(<View />);
    fireEvent.click(screen.getByRole('button', { name: 'Request debate' }));
    expect(mutate).toHaveBeenCalledOnce();
  });

  it('keeps ordinary matchmaking outside a debate-again session', () => {
    render(<View picker={false} />);
    expect(mocks.matchmaking).toHaveBeenCalledWith(expect.objectContaining({ claimId: 'claim-1' }));
  });
});
