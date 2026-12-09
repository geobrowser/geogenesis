import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ClaimResponseSummary } from '~/core/claims/browse/claim-response-summary';
import { pendingActionsAtom } from '~/core/state/pending-actions';

import { DebateClaimControls } from './debate-claim-controls';

// "See arguments" (GEO-3975) reads the claim's stance counts; here only whether it may ask.
const stanceCounts = vi.hoisted(() => vi.fn());
vi.mock('~/core/claims/stance/use-claim-stance-claims', () => ({
  useClaimStanceCounts: stanceCounts,
  useClaimStanceClaims: () => ({ rows: [], totalCount: null, status: 'pending', refetch: () => {} }),
}));
stanceCounts.mockImplementation(() => ({ supporting: null, opposing: null }));

// GEO-3963. The explore card's results band: when it opens, what it says, and that it never folds
// shut and springs back while a signed-out vote is handed to a new account.

type Control = React.ComponentProps<typeof DebateClaimControls>['response']['control'];
type Response = React.ComponentProps<typeof DebateClaimControls>['response'];

const counted = (total: number, percent: number) =>
  ({ isLoading: false, hasCounts: true, total, percent }) as unknown as ClaimResponseSummary;

function makeResponse({
  control = {},
  summary = counted(40, 62),
  isViewerResponseResolved = true,
}: {
  control?: Partial<Record<keyof Control, unknown>>;
  summary?: ClaimResponseSummary;
  isViewerResponseResolved?: boolean;
} = {}): Response {
  return {
    responseKind: 'stance',
    summary,
    isViewerResponseResolved,
    control: {
      optimisticPositions: [],
      viewerPosition: null,
      respond: () => {},
      canRespond: true,
      isResponseSubmitting: false,
      isResponsePending: false,
      actionTitle: () => '',
      localVoteSide: null,
      responseError: null,
      ...control,
    },
  } as unknown as Response;
}

const store = () => createStore();

function Controls({
  response,
  jotai,
  look = 'explore',
  summaryLayout = 'results-reveal',
}: {
  response: Response;
  jotai: ReturnType<typeof createStore>;
  look?: React.ComponentProps<typeof DebateClaimControls>['look'];
  summaryLayout?: React.ComponentProps<typeof DebateClaimControls>['summaryLayout'];
}) {
  return (
    <Provider store={jotai}>
      <div style={{ ['--card-pad' as string]: '20px' }}>
        <DebateClaimControls
          claimId="claim-1"
          spaceId="space-1"
          response={response}
          summaryLayout={summaryLayout}
          look={look}
        />
      </div>
    </Provider>
  );
}

const reveal = (container: HTMLElement) => container.querySelector('[data-claim-results-reveal]') as HTMLElement;

afterEach(cleanup);

describe('DebateClaimControls explore results band', () => {
  it('stays mounted and hidden until the viewer holds a side', () => {
    const { container } = render(<Controls response={makeResponse()} jotai={store()} />);

    expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'closed');
    expect(reveal(container)).toHaveAttribute('aria-hidden', 'true');
  });

  // A signed-out vote on a claim 40 people have answered: the counts, and nothing more. The default
  // and app looks add "Not counted yet · Save"; the explore look leaves the ask to the save-your-votes
  // toast the device vote raises on its own (round 8).
  it('shows the counts for a device vote on a counted claim, with no "Not counted yet · Save" line', () => {
    const { container } = render(
      <Controls response={makeResponse({ control: { localVoteSide: true } })} jotai={store()} />
    );

    expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');
    expect(screen.getByText('62% Agree')).toBeInTheDocument();
    expect(screen.getByText('40 Votes')).toBeInTheDocument();
    expect(screen.queryByText(/Not counted yet/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(container.querySelector('[data-geo-analytics-label="save_votes_inline"]')).toBeNull();
  });

  it('reads "Your vote" with the side where nothing is counted yet', () => {
    render(
      <Controls
        response={makeResponse({ control: { localVoteSide: false }, summary: counted(0, 0) })}
        jotai={store()}
      />
    );

    expect(screen.getByText('Your vote')).toBeInTheDocument();
    expect(screen.getByText('Disagree', { selector: 'span.text-\\[\\#595959\\]' })).toBeInTheDocument();
    expect(screen.queryByText(/^Not counted yet/)).toBeNull();
  });

  it('says so while the counts load, and when they fail', () => {
    const { rerender } = render(
      <Controls
        response={makeResponse({
          control: { viewerPosition: true },
          summary: { isLoading: true, hasCounts: false, total: 0 } as unknown as ClaimResponseSummary,
        })}
        jotai={store()}
      />
    );
    expect(screen.getByText('Loading results…')).toBeInTheDocument();

    rerender(
      <Controls
        response={makeResponse({
          control: { viewerPosition: true },
          summary: { isLoading: false, hasCounts: false, total: 0 } as unknown as ClaimResponseSummary,
        })}
        jotai={store()}
      />
    );
    expect(screen.getByText('Results unavailable')).toBeInTheDocument();
  });

  it('opens in place for a card that arrives holding a side, and animates only a vote made here', () => {
    const respond = vi.fn();
    const jotai = store();
    const { container, rerender } = render(
      <Controls response={makeResponse({ control: { respond } })} jotai={jotai} />
    );
    // The response resolved late: still no animation.
    rerender(<Controls response={makeResponse({ control: { respond, viewerPosition: true } })} jotai={jotai} />);
    expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');
    expect(reveal(container)).toHaveAttribute('data-still');

    // Clearing it here is a vote made here.
    fireEvent.click(screen.getByRole('button', { name: /^Agree/ }));
    expect(respond).toHaveBeenCalledWith(true);
    rerender(<Controls response={makeResponse({ control: { respond } })} jotai={jotai} />);
    expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'closed');
    expect(reveal(container)).not.toHaveAttribute('data-still');
  });

  describe('signing in after a signed-out vote', () => {
    // The device vote clears the moment the account connects; the server's answer comes later.
    const handOff = (jotai: ReturnType<typeof createStore>) => {
      const view = render(<Controls response={makeResponse({ control: { localVoteSide: true } })} jotai={jotai} />);
      view.rerender(
        <Controls response={makeResponse({ control: {}, isViewerResponseResolved: false })} jotai={jotai} />
      );
      expect(reveal(view.container)).toHaveAttribute('data-claim-results-reveal', 'open');
      return view;
    };

    it('stays open onto the saved side', () => {
      const jotai = store();
      const { container, rerender } = handOff(jotai);
      rerender(
        <Controls
          response={makeResponse({ control: { isResponsePending: true, viewerPosition: true } })}
          jotai={jotai}
        />
      );
      rerender(<Controls response={makeResponse({ control: { viewerPosition: true } })} jotai={jotai} />);

      expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');
      expect(screen.queryByText(/^Not counted yet/)).toBeNull();
    });

    it('stays open onto the restored device vote when the save is declined', () => {
      const jotai = store();
      const { container, rerender } = handOff(jotai);
      rerender(<Controls response={makeResponse({ control: { localVoteSide: true } })} jotai={jotai} />);

      expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');
      expect(screen.getByText('62% Agree')).toBeInTheDocument();
      expect(screen.queryByText(/^Not counted yet/)).toBeNull();
    });

    it('stays open, with the error, when the save fails', () => {
      const jotai = store();
      const { container, rerender } = handOff(jotai);
      rerender(<Controls response={makeResponse({ control: { isResponseSubmitting: true } })} jotai={jotai} />);
      expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');
      rerender(
        <Controls
          response={makeResponse({ control: { localVoteSide: true, responseError: 'Could not save your vote' } })}
          jotai={jotai}
        />
      );

      expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');
      expect(screen.getByRole('alert')).toHaveTextContent('Could not save your vote');
    });

    it('waits for a vote still queued for the new account', () => {
      const jotai = store();
      jotai.set(pendingActionsAtom, [{ id: 'claim-position:claim-1:space-1' }] as never);
      const { container, rerender } = handOff(jotai);
      // Resolved, nothing publishing — but the queued vote has not run yet.
      rerender(<Controls response={makeResponse()} jotai={jotai} />);
      expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');

      jotai.set(pendingActionsAtom, []);
      rerender(<Controls response={makeResponse({ control: { viewerPosition: true } })} jotai={jotai} />);
      expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'open');
    });

    it('closes only once the vote is gone everywhere', () => {
      const jotai = store();
      const { container, rerender } = handOff(jotai);
      rerender(<Controls response={makeResponse()} jotai={jotai} />);

      expect(reveal(container)).toHaveAttribute('data-claim-results-reveal', 'closed');
    });
  });
});

// Adding the explore look must leave the hosts that already draw these controls exactly as they were.
describe('DebateClaimControls default and app looks', () => {
  it('keeps the default look’s one note under its pill, with no reveal', () => {
    const { container } = render(
      <Controls
        // Nobody has answered, so the stacked summary draws nothing and needs no responders query.
        response={makeResponse({ control: { localVoteSide: true }, summary: counted(0, 0) })}
        jotai={store()}
        look="default"
        summaryLayout="stacked"
      />
    );

    // The default pill draws its own note under the held side; the controls add none of their own.
    expect(screen.getAllByText(/^Not counted yet/)).toHaveLength(1);
    expect(screen.getByText(/^Not counted yet/).previousElementSibling).toContainElement(
      screen.getByRole('button', { name: /^Agree/ })
    );
    expect(reveal(container)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Your position' })).toBeNull();
  });

  it('keeps the app look’s results row and note, with no reveal', () => {
    const { container } = render(
      <Controls
        response={makeResponse({ control: { localVoteSide: true } })}
        jotai={store()}
        look="app"
        summaryLayout="results"
      />
    );

    expect(reveal(container)).toBeNull();
    expect(container.querySelector('[data-claim-results-look="explore"]')).toBeNull();
    expect(container.querySelector('[data-claim-results]')).toHaveClass('pt-5');
    expect(screen.getByText(/^Not counted yet/)).toBeInTheDocument();
    expect(container.querySelectorAll('[data-app-vote-icon]')).toHaveLength(2);
  });
});

describe('DebateClaimControls explore See arguments', () => {
  const countsAsked = () => stanceCounts.mock.calls.some(([args]) => (args as { enabled: boolean }).enabled);

  it('asks for no counts for results open on mount, and offers the row', () => {
    stanceCounts.mockClear();
    const { container } = render(
      <Controls response={makeResponse({ control: { viewerPosition: true } })} jotai={store()} />
    );

    expect(screen.getByRole('button', { name: 'See arguments' })).toBeInTheDocument();
    expect(reveal(container).className).toContain('-mb-[var(--card-pad,20px)]');
    expect(countsAsked()).toBe(false);
  });

  it('asks for the counts once a vote is cast on this card', () => {
    stanceCounts.mockClear();
    const respond = vi.fn();
    const jotai = store();
    const { rerender } = render(<Controls response={makeResponse({ control: { respond } })} jotai={jotai} />);
    expect(screen.queryByRole('button', { name: 'See arguments' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /^Agree/ }));
    rerender(<Controls response={makeResponse({ control: { respond, localVoteSide: true } })} jotai={jotai} />);

    expect(countsAsked()).toBe(true);
  });

  it('leaves the band unflushed when the claim has no arguments', () => {
    stanceCounts.mockImplementation(() => ({ supporting: 0, opposing: 0 }));
    const { container } = render(
      <Controls response={makeResponse({ control: { viewerPosition: false } })} jotai={store()} />
    );

    expect(screen.queryByRole('button', { name: 'See arguments' })).toBeNull();
    expect(reveal(container).className).not.toContain('-mb-');
    stanceCounts.mockImplementation(() => ({ supporting: null, opposing: null }));
  });
});
