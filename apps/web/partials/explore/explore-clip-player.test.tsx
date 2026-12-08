import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { joinPlaybackGroup } from '~/core/debates/moments-player/exclusive-playback';

import { EXPLORE_CLIPS_PLAYBACK_GROUP, ExploreClipPlayer } from './explore-clip-player';

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  plays: new Map<string, () => void>(),
}));

vi.mock('~/core/analytics', () => ({ capture: mocks.capture }));
vi.mock('~/core/debates/moments-player/use-moments-speakers', () => ({ useMomentsSpeakers: () => null }));

// The real player reads the reel and drives a <video>; here it only has to hand over its props.
vi.mock('~/core/debates/moments-player/debate-moments-player', () => ({
  DebateMomentsPlayer: ({
    debateId,
    label,
    playbackGroup,
    onPlay,
  }: {
    debateId: string;
    label: string;
    playbackGroup?: string;
    onPlay?: () => void;
  }) => {
    if (onPlay) mocks.plays.set(debateId, onPlay);
    return <section aria-label={label} data-testid={`moments-${debateId}`} data-group={playbackGroup} />;
  },
}));

function Clip({ debateId, onScreen }: { debateId: string; onScreen: boolean }) {
  return (
    <ExploreClipPlayer
      debateId={debateId}
      entityId={`entity-${debateId}`}
      spaceId="space-1"
      label={`Debate ${debateId}`}
      onScreen={onScreen}
    />
  );
}

function Two({ aOnScreen, bOnScreen }: { aOnScreen: boolean; bOnScreen: boolean }) {
  return (
    <>
      <Clip debateId="a" onScreen={aOnScreen} />
      <Clip debateId="b" onScreen={bOnScreen} />
    </>
  );
}

/** Stands in for a playing clip in the group: the real player pauses itself when this is called. */
let paused: ReturnType<typeof vi.fn<() => void>>;
let leave: () => void;

beforeEach(() => {
  paused = vi.fn<() => void>();
  leave = joinPlaybackGroup(EXPLORE_CLIPS_PLAYBACK_GROUP, { pause: paused });
});

afterEach(() => {
  leave();
  cleanup();
  mocks.plays.clear();
  mocks.capture.mockReset();
});

function play(debateId: string) {
  act(() => mocks.plays.get(debateId)?.());
}

describe('ExploreClipPlayer (GEO-3966)', () => {
  it("plays the debate's moments in the Explore clips group", () => {
    render(<Clip debateId="a" onScreen />);

    expect(screen.getByTestId('moments-a')).toHaveAttribute('data-group', EXPLORE_CLIPS_PLAYBACK_GROUP);
    expect(screen.getByRole('region', { name: 'Debate a' })).toBeInTheDocument();
  });

  it('names a clip played in Explore for analytics', () => {
    render(<Clip debateId="a" onScreen />);
    play('a');

    expect(mocks.capture).toHaveBeenCalledWith('element_clicked', {
      element_action: 'play_explore_clip',
      entity_id: 'entity-a',
      space_id: 'space-1',
    });
  });

  it('stops the clip it played when the card scrolls off the screen', () => {
    const { rerender } = render(<Clip debateId="a" onScreen />);
    play('a');
    expect(paused).not.toHaveBeenCalled();

    rerender(<Clip debateId="a" onScreen={false} />);
    expect(paused).toHaveBeenCalledTimes(1);
  });

  it('leaves the playing clip alone when a card that is not playing scrolls away', () => {
    const { rerender } = render(<Two aOnScreen bOnScreen />);
    play('a');
    play('b');

    // A was stopped by B starting, so A leaving the screen must not stop B.
    rerender(<Two aOnScreen={false} bOnScreen />);
    expect(paused).not.toHaveBeenCalled();

    rerender(<Two aOnScreen={false} bOnScreen={false} />);
    expect(paused).toHaveBeenCalledTimes(1);
  });

  it('stops nothing when a card that never played scrolls away', () => {
    const { rerender } = render(<Clip debateId="a" onScreen />);
    rerender(<Clip debateId="a" onScreen={false} />);

    expect(paused).not.toHaveBeenCalled();
  });
});
