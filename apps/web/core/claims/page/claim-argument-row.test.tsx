import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { TemplateVoteBinding } from '~/core/templates/primitives/template-claim-vote';

import { ArgumentVoteControl, PendingArgumentRow, argumentTally } from './claim-argument-row';

// The vote row has its own suite; here it only has to say which side was pressed.
vi.mock('~/partials/explore/explore-card/explore-decision-row', () => ({
  ExploreDecisionRow: ({ onRespond }: { onRespond: (position: boolean) => void }) => (
    <div role="group" aria-label="Your position">
      <button type="button" onClick={() => onRespond(true)}>
        Agree
      </button>
      <button type="button" onClick={() => onRespond(false)}>
        Disagree
      </button>
    </div>
  ),
}));

afterEach(cleanup);

function binding(overrides: Partial<TemplateVoteBinding> = {}): TemplateVoteBinding {
  return {
    userVote: null,
    agreeCount: 3,
    disagreeCount: 1,
    disabled: false,
    press: vi.fn(),
    titleFor: () => undefined,
    error: null,
    ...overrides,
  };
}

/** A host that holds the vote the way `TemplateClaimVote` does: a press sets the side. */
function Host({ initial = null }: { initial?: TemplateVoteBinding['userVote'] }) {
  const [userVote, setUserVote] = React.useState(initial);
  const vote = binding({
    userVote,
    agreeCount: 3 + (userVote === 'agree' ? 1 : 0),
    disagreeCount: 1 + (userVote === 'disagree' ? 1 : 0),
    press: choice => setUserVote(current => (current === choice ? null : choice)),
  });
  return <ArgumentVoteControl title="A claim" vote={vote} />;
}

describe('argumentTally', () => {
  it("draws the held side's share of the votes", () => {
    expect(argumentTally({ userVote: 'agree', agreeCount: 3, disagreeCount: 1 })).toEqual({ total: 4, share: 75 });
    expect(argumentTally({ userVote: 'disagree', agreeCount: 3, disagreeCount: 1 })).toEqual({ total: 4, share: 25 });
    expect(argumentTally({ userVote: 'agree', agreeCount: 0, disagreeCount: 0 })).toEqual({ total: 0, share: 0 });
  });
});

describe('ArgumentVoteControl', () => {
  it('shows Agree / Disagree until the reader votes, then the compact tally', () => {
    render(<Host />);
    expect(screen.getByRole('group', { name: 'Your position' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Agree' }));

    const tally = screen.getByRole('button', { name: 'Change vote: Agree, 80 percent, 5 votes' });
    expect(tally).toHaveTextContent('80%');
    expect(tally).toHaveTextContent('5 Votes');
    expect(screen.queryByRole('group', { name: 'Your position' })).not.toBeInTheDocument();
  });

  it('opens on the tally for a vote already held, and a click on it brings the pills back to change it', () => {
    render(<Host initial="agree" />);
    fireEvent.click(screen.getByRole('button', { name: /^Change vote: Agree/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Disagree' }));

    expect(screen.getByRole('button', { name: 'Change vote: Disagree, 40 percent, 5 votes' })).toBeInTheDocument();
  });

  it('keeps keyboard focus in the row as the tally and the pills replace each other', () => {
    render(<Host initial="agree" />);
    const tally = screen.getByRole('button', { name: /^Change vote: Agree/ });
    tally.focus();
    fireEvent.click(tally);
    expect(screen.getByRole('button', { name: 'Agree' })).toHaveFocus();

    const disagree = screen.getByRole('button', { name: 'Disagree' });
    disagree.focus();
    fireEvent.click(disagree);
    expect(screen.getByRole('button', { name: /^Change vote: Disagree/ })).toHaveFocus();
  });

  it('says "Vote" for a single vote', () => {
    render(
      <ArgumentVoteControl title="A claim" vote={binding({ userVote: 'agree', agreeCount: 1, disagreeCount: 0 })} />
    );
    expect(screen.getByRole('button', { name: 'Change vote: Agree, 100 percent, 1 vote' })).toHaveTextContent('1 Vote');
  });
});

// The prototype's measure (parity C2/C11): the panel inset on both sides, no room kept for "+", and
// the text in #151515.
describe('row measure', () => {
  it("gives the row's text the panel's full width, in the prototype's ink", () => {
    render(<PendingArgumentRow title="A long claim" status="Publishing" />);
    const text = screen.getByText('A long claim');
    const row = text.closest('article') as HTMLElement;
    expect(row.className).not.toContain('pr-[67px]');
    expect(row).toHaveClass('px-[clamp(12px,calc(5cqw-32px),20px)]', '@max-[840px]/claimpage:px-4');
    expect(text).toHaveClass('text-[#151515]');
  });
});
