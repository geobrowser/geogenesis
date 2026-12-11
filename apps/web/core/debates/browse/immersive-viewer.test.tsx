import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Debate } from '~/core/debates/api';
import type { DebateMoment } from '~/core/debates/moments-player/debate-moments';

import { ImmersiveViewerItem, ImmersiveViewerShell } from './immersive-viewer';
import { OVERLAY_VISIBLE_MS } from './immersive-viewer-model';

const mocks = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  reel: null as DebateMoment[] | null,
  mode: 'full' as 'full' | 'moments',
  showFull: vi.fn(),
  showMoments: vi.fn(),
  playerProps: null as Record<string, unknown> | null,
  reelProps: null as Record<string, unknown> | null,
  player: {
    replay: vi.fn(),
    scrub: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    togglePlayback: vi.fn(),
    endMs: () => 600_000 as number | null,
  },
  reelHandle: { replay: vi.fn(), showFullDebate: vi.fn(), togglePause: vi.fn(), skip: vi.fn() },
  transcriptClaims: [] as Array<{ id: string; text: string; spaceId: string | null }>,
  landscape: false,
  holdsSide: false,
  inlineUnavailable: false,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: mocks.back, push: mocks.push, replace: mocks.replace }),
}));
vi.mock('~/core/debates/hooks', () => ({ useDebateMedia: () => ({ data: { turn_segments: [] } }) }));
vi.mock('./inline-playback', () => ({ useInlinePlaybackUnavailable: () => mocks.inlineUnavailable }));
vi.mock('~/core/hooks/use-comments', () => ({ useComments: () => ({ totalCount: 3 }) }));
vi.mock('~/core/hooks/use-media-query', () => ({ useMediaQuery: () => mocks.landscape }));
vi.mock('~/core/debates/use-drawable-debate-claims', () => ({
  useDrawableDebateClaims: () => ({ transcript: { claims: { all: mocks.transcriptClaims } } }),
}));
vi.mock('./lazy-share-dialog', () => ({ DebateShareDialog: () => null }));
vi.mock('./use-debate-share-action', () => ({
  useDebateShareAction: () => ({ open: false, onOpen: vi.fn(), onOpenChange: vi.fn(), openerRef: { current: null } }),
}));
vi.mock('./debate-media-mode', () => ({
  useDebateMediaMode: () => ({
    reel: mocks.reel,
    pending: false,
    mode: mocks.reel ? mocks.mode : 'full',
    fullStartSeconds: null,
    fullChosen: false,
    showFull: mocks.showFull,
    showMoments: mocks.showMoments,
  }),
}));
vi.mock('./debate-claim-footer', async () => {
  const React = await import('react');
  return {
    ClaimPositions: ({
      claim,
      onHoldsSideChange,
      actions,
    }: {
      claim: Debate['claim'];
      onHoldsSideChange?: (holds: boolean) => void;
      actions: React.ReactNode;
    }) => {
      React.useEffect(() => onHoldsSideChange?.(mocks.holdsSide), [onHoldsSideChange]);
      return (
        <div data-testid="positions" data-claim={claim.claim_entity_id} data-space={claim.space_id}>
          <button type="button">Agree</button>
          {actions}
        </div>
      );
    },
  };
});
vi.mock('./debate-feed-player', async () => {
  const React = await import('react');
  return {
    DebateFeedPlayer: (props: Record<string, unknown> & { ref?: React.Ref<unknown> }) => {
      mocks.playerProps = props;
      React.useImperativeHandle(props.ref, () => mocks.player);
      return <div data-testid="full-player" data-chrome={String(props.chrome)} />;
    },
  };
});
vi.mock('~/core/debates/moments-player/moments-card-player', async () => {
  const React = await import('react');
  return {
    MomentsCardPlayer: (props: Record<string, unknown> & { ref?: React.Ref<unknown> }) => {
      mocks.reelProps = props;
      React.useImperativeHandle(props.ref, () => mocks.reelHandle);
      return <div data-testid="reel-player" />;
    },
  };
});

class FakeIntersectionObserver {
  observe() {}
  disconnect() {}
}

function debate(): Debate {
  return {
    id: 'debate-1',
    claim: { id: 'c', claim: 'Cities should ban cars', claim_entity_id: 'claim-1', space_id: 'space-1' },
    participants: [
      { participant_slot: 1, position: 'agree' },
      { participant_slot: 2, position: 'disagree' },
    ],
  } as unknown as Debate;
}

function moment(index: number, claimText: string, startMs: number, participantSlot = 1): DebateMoment {
  return {
    id: `clip-${index}`,
    momentIndex: index,
    claimIndex: index,
    claimText,
    participantSlot,
    clipUrl: `https://clips/${index}`,
    durationMs: 10_000,
    debateStartMs: startMs,
    debateEndMs: startMs + 10_000,
    cutStartMs: startMs,
    cutEndMs: startMs + 10_000,
    captions: [],
  };
}

function renderItem(overrides: Partial<React.ComponentProps<typeof ImmersiveViewerItem>> = {}) {
  const props: React.ComponentProps<typeof ImmersiveViewerItem> = {
    debate: debate(),
    spaceId: 'space-1',
    active: true,
    mode: 'full',
    onModeChange: vi.fn(),
    initialSeekSeconds: null,
    preload: false,
    buffer: false,
    releaseMedia: false,
    root: null,
    onActivate: vi.fn(),
    onPlaybackRequest: vi.fn(),
    onOpenComments: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<ImmersiveViewerItem {...props} />) };
}

const overlay = () => document.querySelector('[data-viewer-overlay]');

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  mocks.reel = null;
  mocks.mode = 'full';
  mocks.inlineUnavailable = false;
  mocks.transcriptClaims = [];
  mocks.landscape = false;
  mocks.holdsSide = false;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('ImmersiveViewerShell (GEO-3973)', () => {
  function renderShell(overrides: Partial<React.ComponentProps<typeof ImmersiveViewerShell>> = {}) {
    const onStep = vi.fn();
    render(
      <ImmersiveViewerShell
        sidePanel={null}
        labelledBy={undefined}
        hasPrevious={false}
        hasNext
        onStep={onStep}
        returnHref="/explore"
        backToSource
        {...overrides}
      >
        <input aria-label="Seek" />
      </ImmersiveViewerShell>
    );
    return { onStep };
  }

  it('is a modal dialog with Close and the pager, Previous disabled at the start', () => {
    renderShell();
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Previous debate' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next debate' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Close full view' })).toHaveAttribute(
      'data-geo-analytics-intent',
      'close_fullscreen'
    );
  });

  it('steps with the arrow keys, but not from the seek bar or past an end', () => {
    const { onStep } = renderShell();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowDown' });
    expect(onStep).toHaveBeenCalledWith(1);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowUp' });
    expect(onStep).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByLabelText('Seek'), { key: 'ArrowDown' });
    expect(onStep).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape: Back to Explore when the tab came from it, else to the Explore view', () => {
    renderShell();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(mocks.back).toHaveBeenCalledTimes(1);
    cleanup();
    renderShell({ backToSource: false });
    fireEvent.click(screen.getByRole('button', { name: 'Close full view' }));
    expect(mocks.push).toHaveBeenCalledWith('/explore');
  });

  it('closes on to the page of the debate on screen when it has its own (a claim page’s Related debate)', () => {
    renderShell({ closeHref: '/space/s2/claim2?debate=bbbb2222' });
    fireEvent.click(screen.getByRole('button', { name: 'Close full view' }));
    expect(mocks.replace).toHaveBeenCalledWith('/space/s2/claim2?debate=bbbb2222');
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it('leaves Escape to a text field inside it (a comment being written)', () => {
    render(
      <ImmersiveViewerShell
        sidePanel={<textarea aria-label="Comment" />}
        labelledBy={undefined}
        hasPrevious={false}
        hasNext
        onStep={vi.fn()}
        returnHref="/explore"
        backToSource
      >
        <div />
      </ImmersiveViewerShell>
    );
    fireEvent.keyDown(screen.getByLabelText('Comment'), { key: 'Escape' });
    expect(mocks.back).not.toHaveBeenCalled();
  });

  it('wraps Tab from the last focusable, a text field included, to the first', () => {
    render(
      <ImmersiveViewerShell
        sidePanel={<textarea aria-label="Comment" />}
        labelledBy={undefined}
        hasPrevious={false}
        hasNext
        onStep={vi.fn()}
        returnHref="/explore"
        backToSource
      >
        <button type="button">First</button>
      </ImmersiveViewerShell>
    );
    // jsdom lays nothing out: every element reads as having no box.
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
    const comment = screen.getByLabelText('Comment');
    comment.focus();
    fireEvent.keyDown(comment, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
    vi.restoreAllMocks();
  });
});

describe('ImmersiveViewerItem (GEO-3973)', () => {
  it('opens on the full debate with the title, timecode and seek bar in the header and the viewer player', () => {
    mocks.reel = [moment(0, 'Cars kill', 0)];
    renderItem();
    expect(screen.getByRole('heading', { name: 'Cities should ban cars' })).toBeInTheDocument();
    expect(screen.getByText('00:00')).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Debate playback position' })).toBeInTheDocument();
    expect(screen.getByTestId('full-player')).toHaveAttribute('data-chrome', 'viewer');
    expect(screen.getByRole('button', { name: 'Switch to moments' })).toHaveTextContent('Moments');
  });

  it("draws the prototype's mode glyphs: the moments card in full mode, the clapperboard in moments mode", () => {
    mocks.reel = [moment(0, 'First', 0), moment(1, 'Second', 30_000)];
    const { props, rerender } = renderItem();
    const glyph = (name: string) =>
      screen.getByRole('button', { name }).querySelector('svg')?.getAttribute('data-mode-glyph');
    expect(glyph('Switch to moments')).toBe('moments');

    mocks.mode = 'moments';
    rerender(<ImmersiveViewerItem {...props} mode="moments" />);
    expect(glyph('Watch full debate')).toBe('full');
  });

  it('switches to the moment the full debate is in, and the reel draws its bars in the header', () => {
    mocks.reel = [moment(0, 'First', 0), moment(1, 'Second', 30_000), moment(2, 'Third', 60_000)];
    const { props, rerender } = renderItem();
    act(() => (mocks.playerProps!.onPlayheadChange as (s: number) => void)(65));
    fireEvent.click(screen.getByRole('button', { name: 'Switch to moments' }));
    expect(mocks.showMoments).toHaveBeenCalled();
    expect(props.onModeChange).toHaveBeenCalledWith('moments');

    mocks.mode = 'moments';
    rerender(<ImmersiveViewerItem {...props} mode="moments" />);
    const viewer = mocks.reelProps!.viewer as { header: HTMLElement | null; initialIndex: number };
    expect(viewer.initialIndex).toBe(2);
    expect(viewer.header).toBeInstanceOf(HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: 'Watch full debate' }));
    expect(mocks.reelHandle.showFullDebate).toHaveBeenCalled();
  });

  it('a seek lands once, on release, through the player, even released off the bar', () => {
    renderItem();
    const seek = screen.getByRole('slider', { name: 'Debate playback position' });
    fireEvent.pointerDown(seek);
    fireEvent.change(seek, { target: { value: '120' } });
    expect(screen.getByText('02:00')).toBeInTheDocument();
    expect(mocks.player.scrub).not.toHaveBeenCalled();
    fireEvent.pointerUp(window);
    expect(mocks.player.scrub).toHaveBeenCalledTimes(1);
    expect(mocks.player.scrub).toHaveBeenCalledWith(120);
    fireEvent.pointerUp(window);
    expect(mocks.player.scrub).toHaveBeenCalledTimes(1);
  });

  it('seeks from the keyboard on keyup, and not when Tab only lands on the bar', () => {
    renderItem();
    const seek = screen.getByRole('slider', { name: 'Debate playback position' });
    fireEvent.keyUp(seek, { key: 'Tab' });
    expect(mocks.player.scrub).not.toHaveBeenCalled();
    fireEvent.change(seek, { target: { value: '30' } });
    fireEvent.keyUp(seek, { key: 'ArrowRight' });
    expect(mocks.player.scrub).toHaveBeenCalledWith(30);
  });

  it("puts the current moment's claim over the video and votes on that claim", () => {
    mocks.reel = [moment(0, 'Cars kill people', 0, 2)];
    mocks.transcriptClaims = [{ id: 'claim-9', text: 'cars kill  people', spaceId: 'space-7' }];
    renderItem();
    expect(overlay()).toHaveTextContent('Cars kill people');
    expect(screen.getByTestId('positions')).toHaveAttribute('data-claim', 'claim-9');
    expect(screen.getByTestId('positions')).toHaveAttribute('data-space', 'space-7');
  });

  it("falls back to the debate's own claim without moments", () => {
    renderItem();
    expect(overlay()).toHaveTextContent('Cities should ban cars');
    expect(screen.getByTestId('positions')).toHaveAttribute('data-claim', 'claim-1');
  });

  it('fades the overlay after 7 s of the full debate playing, and a press on the video brings it back', () => {
    vi.useFakeTimers();
    renderItem();
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ playing: true }));
    act(() => vi.advanceTimersByTime(OVERLAY_VISIBLE_MS - 400));
    expect(overlay()).not.toHaveAttribute('data-away');
    act(() => vi.advanceTimersByTime(600));
    expect(overlay()).toHaveAttribute('data-away', 'true');
    fireEvent.pointerDown(screen.getByTestId('full-player'));
    expect(overlay()).not.toHaveAttribute('data-away');
  });

  it('brings a faded overlay back for a keyboard (focus moving in the panel) and after a seek', () => {
    vi.useFakeTimers();
    renderItem();
    const play = () => act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ playing: true }));
    play();
    act(() => vi.advanceTimersByTime(OVERLAY_VISIBLE_MS + 400));
    expect(overlay()).toHaveAttribute('data-away', 'true');
    act(() => screen.getByRole('slider', { name: 'Debate playback position' }).focus());
    expect(overlay()).not.toHaveAttribute('data-away');
    expect(overlay()).not.toHaveAttribute('inert');

    act(() => vi.advanceTimersByTime(OVERLAY_VISIBLE_MS + 400));
    expect(overlay()).toHaveAttribute('data-away', 'true');
    const seek = screen.getByRole('slider', { name: 'Debate playback position' });
    fireEvent.change(seek, { target: { value: '40' } });
    fireEvent.keyUp(seek, { key: 'ArrowRight' });
    expect(overlay()).not.toHaveAttribute('data-away');
  });

  it("keeps comments and share, with no vote, on a moment whose claim the graph doesn't list", () => {
    mocks.reel = [moment(0, 'Unlisted claim', 0)];
    mocks.transcriptClaims = [];
    renderItem();
    expect(overlay()).toHaveTextContent('Unlisted claim');
    expect(screen.queryByTestId('positions')).toBeNull();
    expect(screen.getByRole('button', { name: /Open comments/ })).toBeInTheDocument();
  });

  it("follows the viewer's mode when a debate switched earlier is shown again", () => {
    mocks.reel = [moment(0, 'First', 0)];
    mocks.mode = 'moments';
    renderItem({ mode: 'full' });
    expect(mocks.showFull).toHaveBeenCalledWith(null);
    cleanup();
    vi.clearAllMocks();

    mocks.mode = 'full';
    renderItem({ mode: 'moments' });
    expect(mocks.showMoments).toHaveBeenCalled();
    cleanup();
    vi.clearAllMocks();

    // Off screen it is left alone: it follows when it is the one shown.
    mocks.mode = 'moments';
    renderItem({ mode: 'full', active: false });
    expect(mocks.showFull).not.toHaveBeenCalled();
  });

  it('fits the moments clip on a landscape phone instead of covering the stage', () => {
    mocks.reel = [moment(0, 'First', 0)];
    mocks.mode = 'moments';
    renderItem({ mode: 'moments' });
    expect((mocks.reelProps!.viewer as { fit: string }).fit).toBe('cover');
    cleanup();
    mocks.landscape = true;
    renderItem({ mode: 'moments' });
    expect((mocks.reelProps!.viewer as { fit: string }).fit).toBe('contain');
  });

  it('keeps the overlay up once the viewer holds a side, in Moments mode, and docked on a landscape phone', () => {
    vi.useFakeTimers();
    mocks.holdsSide = true;
    renderItem();
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ playing: true }));
    act(() => vi.advanceTimersByTime(20_000));
    expect(overlay()).not.toHaveAttribute('data-away');
    cleanup();

    mocks.holdsSide = false;
    mocks.landscape = true;
    renderItem();
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ playing: true }));
    act(() => vi.advanceTimersByTime(20_000));
    expect(overlay()).not.toHaveAttribute('data-away');
  });

  it('shows the end screen when the debate ends, and Replay starts it again', () => {
    renderItem();
    act(() => (mocks.playerProps!.onEndedChange as (e: boolean) => void)(true));
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(mocks.player.replay).toHaveBeenCalled();
  });

  it('replays the reel from the end screen in Moments mode', () => {
    mocks.reel = [moment(0, 'First', 0)];
    mocks.mode = 'moments';
    renderItem({ mode: 'moments' });
    act(() => (mocks.reelProps!.viewer as { onFinishedChange: (f: boolean) => void }).onFinishedChange(true));
    fireEvent.click(screen.getByRole('button', { name: 'Replay' }));
    expect(mocks.reelHandle.replay).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Watch full debate' })).toBeDisabled();
  });

  it('draws Replay as one centred 46px pill, not a full-width bar', () => {
    renderItem();
    act(() => (mocks.playerProps!.onEndedChange as (e: boolean) => void)(true));
    const replay = screen.getByRole('button', { name: 'Replay' });
    expect(replay.parentElement).toHaveAttribute('data-viewer-end-screen');
    expect(replay.className).toContain('h-[46px]');
    expect(replay.className).toContain('rounded-[24px]');
    expect(replay.className).not.toContain('flex-1');
    // The app's theme has no `rounded-3xl`: a class it does not define draws square corners.
    expect(replay.className).not.toContain('rounded-3xl');
  });

  it("docks the overlay at the foot of the speaking half and lifts that half's name above it", () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 132 } as DOMRect);
    // The Agree speaker (slot 1) is drawn on top: a moment of theirs docks in the top half.
    mocks.reel = [moment(0, 'Cars kill', 0, 1)];
    renderItem();
    const dock = document.querySelector('[data-viewer-overlay-dock]')!;
    expect(dock.className).toContain('top-0');
    const stage = dock.parentElement!;
    const panes = () => stage.querySelector('.rounded-\\[19px\\]')!.className;
    // An even split until the player says whose turn it is.
    expect(dock.className).toContain('h-1/2');
    expect(panes()).not.toContain('grow-[65.75]');
    // Full debate: the speaker's pane is 65.75% of the stage, as the prototype's (parity S1).
    const speaker = mocks.playerProps!.onSpeakerChange as (slot: 1 | 2 | null) => void;
    act(() => speaker(1));
    expect(dock.className).toContain('h-[65.75%]');
    expect(stage).toHaveAttribute('data-speaking-half', 'top');
    expect(panes()).toContain('[&_[data-debate-slot][data-viewer-half=top]]:grow-[65.75]');
    // The other speaker's turn: the panes follow the turn, the claim stays with its moment's speaker.
    act(() => speaker(2));
    expect(panes()).toContain('[&_[data-debate-slot][data-viewer-half=bottom]]:grow-[65.75]');
    expect(dock.className).toContain('top-0');
    expect(dock.className).toContain('h-[34.25%]');
    expect(stage.style.getPropertyValue('--viewer-overlay-h')).toBe('132px');
    expect(stage.className).toContain('[&_[data-viewer-half=top]_[data-viewer-identity]]:bottom-');
    cleanup();

    mocks.reel = [moment(0, 'Cars kill', 0, 2)];
    renderItem();
    expect(document.querySelector('[data-viewer-overlay-dock]')!.className).toContain('bottom-0');
    expect(document.querySelector('[data-speaking-half]')).toHaveAttribute('data-speaking-half', 'bottom');
    vi.restoreAllMocks();
  });

  it('lets the name back down when the overlay fades', () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 132 } as DOMRect);
    renderItem();
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    act(() => (mocks.playerProps!.onSpeakerChange as (slot: 1 | 2 | null) => void)(2));
    const stage = () => document.querySelector<HTMLElement>('[data-speaking-half]')!;
    expect(stage().style.getPropertyValue('--viewer-overlay-h')).toBe('132px');
    // The transport keeps clear of the overlay and the name above it, and of the name alone after.
    expect(stage().style.getPropertyValue('--viewer-transport-clear')).toBe('188px');
    expect(document.querySelector('[data-viewer-transport]')!.className).toContain(
      'top-[calc(34.25%+(65.75%-var(--viewer-transport-clear))/2)]'
    );
    act(() => vi.advanceTimersByTime(OVERLAY_VISIBLE_MS + 400));
    expect(overlay()).toHaveAttribute('data-away', 'true');
    expect(stage().style.getPropertyValue('--viewer-overlay-h')).toBe('');
    expect(stage().style.getPropertyValue('--viewer-transport-clear')).toBe('44px');
    expect(stage().className).not.toContain('[data-viewer-identity]]:bottom-');
    vi.restoreAllMocks();
  });

  it('keeps the transport down while the debate plays, up for 3 s after a tap, and up while paused', () => {
    vi.useFakeTimers();
    renderItem();
    const transport = () => document.querySelector('[data-viewer-transport]')!;
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    expect(transport()).not.toHaveAttribute('data-shown');
    expect(transport()).toHaveAttribute('inert');

    fireEvent.pointerDown(screen.getByTestId('full-player'));
    expect(transport()).toHaveAttribute('data-shown', 'true');
    act(() => vi.advanceTimersByTime(3100));
    expect(transport()).not.toHaveAttribute('data-shown');

    act(() =>
      (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: false, userPaused: true })
    );
    expect(transport()).toHaveAttribute('data-shown', 'true');
    act(() => vi.advanceTimersByTime(10_000));
    expect(transport()).toHaveAttribute('data-shown', 'true');
  });

  it('stays down for a debate about to autoplay (Next / Previous), which is stopped but not paused', () => {
    renderItem();
    const transport = () => document.querySelector('[data-viewer-transport]')!;
    act(() =>
      (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: false, userPaused: false })
    );
    expect(transport()).not.toHaveAttribute('data-shown');
    expect(transport()).toHaveAttribute('aria-hidden', 'true');
  });

  it('lets a clicked transport go after 3 s, and holds it up only for keyboard focus', () => {
    vi.useFakeTimers();
    renderItem();
    const transport = () => document.querySelector('[data-viewer-transport]')!;
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    let focusVisible = false;
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
      return selector === ':focus-visible' ? focusVisible : matches.call(this, selector);
    });

    // A click focuses the button too (Chrome), but that focus is not `:focus-visible`.
    fireEvent.pointerDown(screen.getByTestId('full-player'));
    act(() => screen.getByRole('button', { name: 'Pause debate' }).focus());
    act(() => vi.advanceTimersByTime(3100));
    expect(transport()).not.toHaveAttribute('data-shown');

    // The keyboard reaching it holds it up.
    fireEvent.pointerDown(screen.getByTestId('full-player'));
    focusVisible = true;
    act(() => screen.getByRole('button', { name: 'Rewind 10 seconds' }).focus());
    act(() => vi.advanceTimersByTime(10_000));
    expect(transport()).toHaveAttribute('data-shown', 'true');
    vi.restoreAllMocks();
  });

  it('holds the transport up for a key pressed on a button a click focused', () => {
    vi.useFakeTimers();
    renderItem();
    const transport = () => document.querySelector('[data-viewer-transport]')!;
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
      return selector === ':focus-visible' ? false : matches.call(this, selector);
    });

    fireEvent.pointerDown(screen.getByTestId('full-player'));
    const pause = screen.getByRole('button', { name: 'Pause debate' });
    act(() => pause.focus());
    fireEvent.keyDown(pause, { key: ' ' });
    act(() => vi.advanceTimersByTime(10_000));
    expect(transport()).toHaveAttribute('data-shown', 'true');
    vi.restoreAllMocks();
  });

  it.each([
    ['loading', { ready: false, playing: false }],
    ['held for its pair', { ready: true, playing: false, pairHeld: true, userPaused: false }],
  ])(
    "says Play while the debate is %s, as the player's own control does, and plays with the measured toggle",
    (_, state) => {
      renderItem();
      const transport = () => document.querySelector('[data-viewer-transport]')!;
      act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)(state));
      expect(transport()).not.toHaveAttribute('data-shown');
      fireEvent.pointerDown(screen.getByTestId('full-player'));
      fireEvent.click(screen.getByRole('button', { name: 'Play debate' }));
      expect(mocks.player.togglePlayback).toHaveBeenCalledTimes(1);
      expect(mocks.player.pause).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['refused', { ready: true, playing: false, autoplayBlocked: true }],
    ['failed', { ready: true, playing: false, error: true }],
  ])(
    'says Play and plays with the measured toggle when autoplay was %s, without holding the transport up',
    (_, state) => {
      renderItem();
      const transport = () => document.querySelector('[data-viewer-transport]')!;
      act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)(state));
      expect(transport()).not.toHaveAttribute('data-shown');
      fireEvent.pointerDown(screen.getByTestId('full-player'));
      fireEvent.click(screen.getByRole('button', { name: 'Play debate' }));
      expect(mocks.player.togglePlayback).toHaveBeenCalledTimes(1);
      expect(mocks.player.pause).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['scrolled away and back', (rerender: (active: boolean) => void) => (rerender(false), rerender(true))],
    [
      'ended and replayed',
      () => {
        act(() => (mocks.playerProps!.onEndedChange as (e: boolean) => void)(true));
        act(() => (mocks.playerProps!.onEndedChange as (e: boolean) => void)(false));
      },
    ],
  ])('drops a keyboard hold on the transport once it has %s', (_, leave) => {
    vi.useFakeTimers();
    const { props, rerender } = renderItem();
    const setActive = (active: boolean) => rerender(<ImmersiveViewerItem {...props} active={active} />);
    const transport = () => document.querySelector('[data-viewer-transport]')!;
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    fireEvent.pointerDown(screen.getByTestId('full-player'));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Pause debate' }), { key: 'Tab' });
    leave(setActive);
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    act(() => vi.advanceTimersByTime(3100));
    expect(transport()).not.toHaveAttribute('data-shown');
  });

  it("drives the full debate from the transport: play, pause and 10 s either way on the player's clock", () => {
    renderItem();
    act(() =>
      (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: false, userPaused: true })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Play debate' }));
    // The player's own measured toggle, not the editor's silent play / pause.
    expect(mocks.player.togglePlayback).toHaveBeenCalledTimes(1);
    expect(mocks.player.play).not.toHaveBeenCalled();

    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    act(() => (mocks.playerProps!.onPlayheadChange as (s: number) => void)(42));
    fireEvent.pointerDown(screen.getByTestId('full-player'));
    fireEvent.click(screen.getByRole('button', { name: 'Pause debate' }));
    expect(mocks.player.togglePlayback).toHaveBeenCalledTimes(2);
    expect(mocks.player.pause).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Forward 10 seconds' }));
    expect(mocks.player.scrub).toHaveBeenLastCalledWith(52);
    fireEvent.click(screen.getByRole('button', { name: 'Rewind 10 seconds' }));
    expect(mocks.player.scrub).toHaveBeenLastCalledWith(32);
  });

  it('drives the reel from the transport in Moments mode, up while it is paused', () => {
    mocks.reel = [moment(0, 'First', 0)];
    mocks.mode = 'moments';
    renderItem({ mode: 'moments' });
    const transport = () => document.querySelector('[data-viewer-transport]')!;
    const report = (state: { paused: boolean; held: boolean }) =>
      act(() => (mocks.reelProps!.viewer as { onTransportChange: (s: typeof state) => void }).onTransportChange(state));
    // Loading or refused: the reel would play on a press, so Play, but not held up.
    report({ paused: true, held: false });
    expect(transport()).not.toHaveAttribute('data-shown');
    expect(within(transport() as HTMLElement).getByRole('button', { name: 'Play debate', hidden: true })).toBeTruthy();
    report({ paused: false, held: false });
    expect(within(transport() as HTMLElement).getByRole('button', { name: 'Pause debate', hidden: true })).toBeTruthy();
    report({ paused: true, held: true });
    expect(transport()).toHaveAttribute('data-shown', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Play debate' }));
    expect(mocks.reelHandle.togglePause).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Rewind 10 seconds' }));
    expect(mocks.reelHandle.skip).toHaveBeenCalledWith(-10);
  });

  it('moves keyboard focus from the transport to Replay when the debate ends under it', () => {
    renderItem();
    act(() => (mocks.playerProps!.onPlaybackState as (s: unknown) => void)({ ready: true, playing: true }));
    fireEvent.pointerDown(screen.getByTestId('full-player'));
    const forward = screen.getByRole('button', { name: 'Forward 10 seconds' });
    act(() => forward.focus());
    fireEvent.keyDown(forward, { key: 'Enter' });
    act(() => (mocks.playerProps!.onEndedChange as (e: boolean) => void)(true));
    expect(screen.getByRole('button', { name: 'Replay' })).toHaveFocus();
  });

  it('has no transport on the end screen', () => {
    renderItem();
    act(() => (mocks.playerProps!.onEndedChange as (e: boolean) => void)(true));
    expect(document.querySelector('[data-viewer-transport]')).toBeNull();
  });

  it('is inert off screen, so only the debate shown is in the dialog', () => {
    renderItem({ active: false });
    expect(document.querySelector('[data-viewer-item]')).toHaveAttribute('inert');
  });
});

describe('ImmersiveViewerItem without inline playback (TikTok)', () => {
  it("leaves the combined video's own Play as the only control: no transport, no seek bar", () => {
    mocks.inlineUnavailable = true;
    renderItem();
    expect(screen.queryByRole('slider', { name: 'Debate playback position' })).toBeNull();
    expect(document.querySelector('[data-viewer-transport]')).toBeNull();
    fireEvent.pointerDown(screen.getByTestId('full-player'));
    expect(document.querySelector('[data-viewer-transport]')).toBeNull();
  });
});
