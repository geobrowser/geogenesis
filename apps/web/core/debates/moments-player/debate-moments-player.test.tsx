import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getGeoChatApiBaseUrl } from '../geo-chat-public-base-url';
import { type DebateMoment, decodeDebateMoments } from './debate-moments';
import { DebateMomentsPlayer, type DebateMomentsPlayerHandle } from './debate-moments-player';

const mocks = vi.hoisted(() => ({
  getDebateExtractedClaims: vi.fn(),
  play: vi.fn(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { configurable: true, value: false });
    this.dispatchEvent(new Event('play'));
    return Promise.resolve();
  }),
  pause: vi.fn(function (this: HTMLMediaElement) {
    Object.defineProperty(this, 'paused', { configurable: true, value: true });
    this.dispatchEvent(new Event('pause'));
  }),
  /** As a browser does: a reload starts the resource over, at 0. Records the src it reloaded with. */
  load: vi.fn(function (this: HTMLMediaElement) {
    if (Object.getOwnPropertyDescriptor(this, 'currentTime')?.writable) this.currentTime = 0;
    return this.getAttribute('src');
  }),
}));

vi.mock('../api', () => ({ getDebateExtractedClaims: mocks.getDebateExtractedClaims }));

const DEBATE = '01a0b080-9a14-7c71-887b-d65ea3df4706';

const payload = {
  // Picked moments: each file was cut 250 ms before its claim's clip (`clip_lead_ms`).
  claims: [0, 1, 2].map(i => ({
    text: ['one', 'two', 'three'][i],
    clip_start_ms: 20_000 + i * 60_000,
    clip_end_ms: 35_000 + i * 60_000,
    clip_lead_ms: 250,
    clip_tail_ms: 250,
  })),
  moments: [0, 1, 2].map(i => ({
    moment_index: i,
    claim_index: i,
    participant_slot: (i % 2) + 1,
    clip_url: `/debates/${DEBATE}/moments/clip-${i}/content`,
    clip_start_ms: 20_000 + i * 60_000,
    clip_end_ms: 35_000 + i * 60_000,
    duration_ms: 15_000,
    subtitles: [{ start_ms: 0, end_ms: 4000, text: `Caption of moment ${i + 1}` }],
  })),
};

const MOMENTS: DebateMoment[] = decodeDebateMoments(payload, 'https://chat.test');

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** The player's one element. */
function videoOf(player: HTMLElement): HTMLVideoElement {
  const video = player.querySelector<HTMLVideoElement>('video');
  if (!video) throw new Error('no video');
  return video;
}

/** Report a length and a position, as the element would while playing. */
function advance(video: HTMLVideoElement, seconds: number, duration = 15) {
  Object.defineProperty(video, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_METADATA });
  Object.defineProperty(video, 'duration', { configurable: true, value: duration });
  Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: seconds });
  fireEvent.loadedMetadata(video);
  fireEvent.timeUpdate(video);
}

/** A clip reaching its end, as a browser reports it: paused, `pause`, then `ended`. */
function playToEnd(video: HTMLVideoElement) {
  Object.defineProperty(video, 'paused', { configurable: true, value: true });
  fireEvent.pause(video);
  fireEvent.ended(video);
}

// The first read goes through the cached moments route; it answers with what the claims read would.
const routeFetch = vi.fn(async (_url: string, init?: RequestInit) => {
  const payload = await mocks.getDebateExtractedClaims(DEBATE, undefined, null, init?.signal, init?.priority);
  return Response.json(payload);
});

beforeEach(() => {
  mocks.getDebateExtractedClaims.mockReset();
  routeFetch.mockClear();
  vi.stubGlobal('fetch', routeFetch);
  mocks.play.mockClear();
  mocks.pause.mockClear();
  mocks.load.mockClear();
  Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: mocks.play });
  Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: mocks.pause });
  Object.defineProperty(HTMLMediaElement.prototype, 'load', { configurable: true, value: mocks.load });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DebateMomentsPlayer', () => {
  it('keeps both debaters in full colour, whoever is speaking', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });
    expect(player.querySelector('[class*="mix-blend"], [class*="808080"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(player.querySelector('[class*="mix-blend"], [class*="808080"]')).toBeNull();
  });

  it('draws no fill over the picture when a tap zone has focus', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    for (const name of ['Pause', 'Previous moment', 'Next moment']) {
      expect(screen.getByRole('button', { name }).className).not.toMatch(/focus-visible:bg-/);
    }
  });

  it('plays from a tap on an edge while paused, without changing the moment', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });
    expect(screen.queryByRole('button', { name: 'Next moment' })).not.toBeInTheDocument();
    // Paused, the play zone covers the whole picture, edges included.
    expect(screen.getByRole('button', { name: 'Play' }).className).toContain('inset-0');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(mocks.play).toHaveBeenCalledTimes(1);
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-0/content');
  });

  it('skips with a tap on an edge while playing', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(screen.getByRole('button', { name: 'Pause' }).className).not.toContain('inset-0');
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-1/content');
  });

  it('shows one bar per moment and steps with the left and right edges', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });

    expect(within(player).getByTestId('moment-segments').children).toHaveLength(3);
    expect(videoOf(player)).toHaveAttribute('src', 'https://chat.test/debates/' + DEBATE + '/moments/clip-0/content');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-1/content');
    expect(screen.getByTestId('moment-segment-0')).toHaveStyle({ width: '100%' });
    expect(screen.getByTestId('moment-segment-1')).toHaveStyle({ width: '0%' });

    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-2/content');

    fireEvent.click(screen.getByRole('button', { name: 'Previous moment' }));
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-1/content');
  });

  it('fills the bar and captions the moment as it plays, then plays on into the next', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(mocks.play).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();

    advance(videoOf(player), 3);
    expect(screen.getByTestId('moment-segment-0')).toHaveStyle({ width: '20%' });
    expect(screen.getByText('Caption of moment 1')).toBeInTheDocument();

    // Paused, the caption gives way to the play disc, which sits over the middle of the picture.
    fireEvent.pause(videoOf(player));
    expect(screen.queryByText('Caption of moment 1')).not.toBeInTheDocument();
    expect(screen.getByTestId('play-indicator')).toBeInTheDocument();
    fireEvent.play(videoOf(player));
    expect(screen.getByText('Caption of moment 1')).toBeInTheDocument();
    expect(screen.queryByTestId('play-indicator')).not.toBeInTheDocument();

    advance(videoOf(player), 6);
    expect(screen.queryByText('Caption of moment 1')).not.toBeInTheDocument();

    fireEvent.ended(videoOf(player));
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-1/content');
    // Playing on: the next clip was started without another press.
    expect(mocks.play).toHaveBeenCalledTimes(2);
  });

  it('expands to the full debate at the moment on screen, with a dot per moment, and closes back to it', () => {
    const onModeChange = vi.fn();
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} onModeChange={onModeChange} />);
    const player = screen.getByRole('region', { name: 'Debate A' });

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    advance(videoOf(player), 2);
    fireEvent.click(screen.getByRole('button', { name: 'Watch the full debate' }));

    const full = videoOf(player);
    expect(full).toHaveAttribute(
      'src',
      `${getGeoChatApiBaseUrl()}/debates/${DEBATE}/media/artifacts/final_video/content`
    );
    expect(onModeChange).toHaveBeenLastCalledWith('full');

    // The full video's metadata arrives: it seeks to where moment 2's file starts in the debate
    // (its claim's clip at 80 s, less the 250 ms lead the file was cut with), plus the 2 s watched.
    Object.defineProperty(full, 'duration', { configurable: true, value: 300 });
    Object.defineProperty(full, 'currentTime', { configurable: true, writable: true, value: 0 });
    fireEvent.loadedMetadata(full);
    expect(full.currentTime).toBe(81.75);
    expect(screen.getByTestId('debate-elapsed')).toHaveTextContent('1:21');
    expect(screen.getByTestId('debate-duration')).toHaveTextContent('5:00');
    expect(screen.getAllByRole('button', { name: /^Jump to moment/ })).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Jump to moment 3' }));
    expect(full.currentTime).toBe(139.75);

    fireEvent.click(screen.getByRole('button', { name: 'Back to moments' }));
    expect(onModeChange).toHaveBeenLastCalledWith('moments');
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-2/content');
  });

  it('opens a debate without moments straight in the full debate, with nothing to close back to', async () => {
    mocks.getDebateExtractedClaims.mockResolvedValue({ claims: [{ text: 'a' }], turns: [], moments: [] });
    renderWithQuery(<DebateMomentsPlayer debateId={DEBATE} label="Debate B" />);

    await screen.findByLabelText('Debate B: full debate');
    const player = screen.getByRole('region', { name: 'Debate B' });
    expect(videoOf(player).getAttribute('src')).toContain('/media/artifacts/final_video/content');
    expect(screen.queryByRole('button', { name: 'Back to moments' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next moment' })).not.toBeInTheDocument();
    // No moments: it just plays the full debate, with no note about it and no moment bars.
    expect(screen.queryByText(/No moments/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('moment-segments')).not.toBeInTheDocument();
    // Read through the shared, cached route, unsigned: the reel is public.
    expect(routeFetch).toHaveBeenCalledWith(`/api/debates/${DEBATE.replace(/-/g, '')}/moments`, expect.anything());
    expect(routeFetch.mock.calls[0]?.[1]?.headers).toBeUndefined();
  });

  it('falls back to the full debate when the moments read fails', async () => {
    mocks.getDebateExtractedClaims.mockRejectedValue(new Error('503'));
    renderWithQuery(<DebateMomentsPlayer debateId={DEBATE} label="Debate B" />);
    expect(await screen.findByLabelText('Debate B: full debate')).toBeInTheDocument();
  });

  it('reads the reel when not given one', async () => {
    mocks.getDebateExtractedClaims.mockResolvedValue(payload);
    renderWithQuery(<DebateMomentsPlayer debateId={DEBATE} label="Debate C" />);
    expect(screen.getByText('Loading…')).toBeInTheDocument();
    expect(await screen.findByLabelText('Debate C: moment 1 of 3')).toHaveAttribute(
      'src',
      `${getGeoChatApiBaseUrl()}/debates/${DEBATE}/moments/clip-0/content`
    );
  });

  it('pauses the other player when one starts', () => {
    render(
      <>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />
        <DebateMomentsPlayer debateId="other-debate" label="Debate B" moments={[]} />
      </>
    );
    const a = videoOf(screen.getByRole('region', { name: 'Debate A' }));
    const b = videoOf(screen.getByRole('region', { name: 'Debate B' }));

    fireEvent.click(within(screen.getByRole('region', { name: 'Debate A' })).getByRole('button', { name: 'Play' }));
    expect(mocks.pause.mock.contexts).toContain(b);
    expect(mocks.pause.mock.contexts).not.toContain(a);

    mocks.pause.mockClear();
    act(() => {
      b.dispatchEvent(new Event('play'));
    });
    expect(mocks.pause.mock.contexts).toEqual([a]);
  });
  it('keeps one element for the whole reel, so a tap-granted play carries to the next moment, and fetches nothing ahead', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });
    const element = videoOf(player);

    // geo-chat signs each clip redirect afresh, so a second element fetching ahead could never
    // share its bytes with this one: one element, and only metadata before a press.
    expect(player.querySelectorAll('video')).toHaveLength(1);
    expect(element).toHaveAttribute('preload', 'metadata');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.ended(element);
    expect(videoOf(player)).toBe(element);
    expect(element.getAttribute('src')).toContain('/moments/clip-1/content');
    expect(mocks.play.mock.contexts).toEqual([element, element]);
    expect(player.querySelectorAll('video')).toHaveLength(1);

    // The full debate plays in the same element too.
    fireEvent.click(screen.getByRole('button', { name: 'Watch the full debate' }));
    expect(videoOf(player)).toBe(element);
    expect(element.getAttribute('src')).toContain('/media/artifacts/final_video/content');
  });

  it('tells the host once per start the viewer makes, not once per moment it plays on into', () => {
    const onPlay = vi.fn();
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} onPlay={onPlay} />);
    const element = videoOf(screen.getByRole('region', { name: 'Debate A' }));

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    playToEnd(element);
    playToEnd(element);
    fireEvent.click(screen.getByRole('button', { name: 'Watch the full debate' }));
    act(() => {
      element.dispatchEvent(new Event('play'));
    });
    expect(onPlay).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(onPlay).toHaveBeenCalledTimes(2);
  });

  it('retries a failed clip from a tap on the picture, keeping Retry while it still fails', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const video = videoOf(screen.getByRole('region', { name: 'Debate A' }));
    fireEvent.error(video);

    expect(screen.getByText('Couldn’t play this moment.').parentElement).toHaveClass('pointer-events-none');
    expect(screen.getByRole('button', { name: 'Retry' })).toHaveClass('pointer-events-auto');
    // The broken media refuses to play, as a browser's does.
    mocks.play.mockImplementationOnce(() => Promise.reject(new DOMException('', 'NotSupportedError')));
    mocks.play.mockImplementationOnce(() => Promise.reject(new DOMException('', 'NotSupportedError')));

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(mocks.load.mock.contexts).toContain(video);
    fireEvent.error(video);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();

    mocks.load.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Previous moment' }));
    expect(mocks.load.mock.contexts).toContain(video);
    fireEvent.error(video);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it("clears a failed clip's error when the viewer steps on, and leaves the play control up", () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });

    fireEvent.error(videoOf(player));
    expect(screen.getByText('Couldn’t play this moment.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(screen.queryByText('Couldn’t play this moment.')).not.toBeInTheDocument();
    expect(screen.getByTestId('play-indicator')).toBeInTheDocument();

    fireEvent.error(videoOf(player));
    fireEvent.click(screen.getByRole('button', { name: 'Watch the full debate' }));
    expect(screen.queryByText('Couldn’t play this debate.')).not.toBeInTheDocument();
  });

  it('steps past a clip that keeps failing, and retries one at the last moment', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const video = videoOf(screen.getByRole('region', { name: 'Debate A' }));

    mocks.play.mockImplementationOnce(() => Promise.reject(new DOMException('', 'NotSupportedError')));
    mocks.play.mockImplementationOnce(() => Promise.reject(new DOMException('', 'NotSupportedError')));

    fireEvent.error(video);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    fireEvent.error(video);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(video.src).toContain('/moments/clip-1/content');
    expect(screen.queryByText('Couldn’t play this moment.')).not.toBeInTheDocument();

    fireEvent.error(video);
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(video.src).toContain('/moments/clip-2/content');
    fireEvent.error(video);
    mocks.load.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(mocks.load.mock.contexts).toContain(video);
    expect(video.src).toContain('/moments/clip-2/content');
    fireEvent.error(video);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('reloads a failed full debate from where it failed when the picture is tapped', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate B" moments={[]} />);
    const video = videoOf(screen.getByRole('region', { name: 'Debate B' }));
    Object.defineProperty(video, 'duration', { configurable: true, value: 300 });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 0 });
    Object.defineProperty(video, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_METADATA });
    fireEvent.loadedMetadata(video);
    video.currentTime = 95;
    fireEvent.timeUpdate(video);

    fireEvent.error(video);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(mocks.load).toHaveBeenCalled();
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(95);
    expect(mocks.play.mock.contexts).toContain(video);
  });

  it('retries the full debate from where it failed, not from the top', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate B" moments={[]} />);
    const video = videoOf(screen.getByRole('region', { name: 'Debate B' }));
    Object.defineProperty(video, 'duration', { configurable: true, value: 300 });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 0 });
    Object.defineProperty(video, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_METADATA });
    fireEvent.loadedMetadata(video);
    video.currentTime = 95;
    fireEvent.timeUpdate(video);

    fireEvent.error(video);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.load).toHaveBeenCalled();
    expect(video.currentTime).toBe(0);
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(95);
    expect(mocks.play.mock.contexts).toContain(video);
  });

  it('keeps the play control down while the reel moves on to a slow next clip, with a quiet loading mark', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const element = videoOf(screen.getByRole('region', { name: 'Debate A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));

    // The next clip has not started yet: its redirect and buffering take a while.
    mocks.play.mockImplementationOnce(function (this: HTMLMediaElement) {
      return new Promise<void>(() => {});
    });
    playToEnd(element);
    expect(screen.queryByTestId('play-indicator')).not.toBeInTheDocument();
    expect(screen.getByTestId('advancing-indicator')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();

    act(() => {
      Object.defineProperty(element, 'paused', { configurable: true, value: false });
      element.dispatchEvent(new Event('play'));
    });
    expect(screen.queryByTestId('advancing-indicator')).not.toBeInTheDocument();
    expect(screen.queryByTestId('play-indicator')).not.toBeInTheDocument();
  });

  it('stops the hand-off when Pause is pressed while the next moment loads', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const element = videoOf(screen.getByRole('region', { name: 'Debate A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    mocks.play.mockImplementationOnce(function (this: HTMLMediaElement) {
      return new Promise<void>(() => {});
    });
    playToEnd(element);
    mocks.pause.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(mocks.pause.mock.contexts).toContain(element);
    expect(screen.queryByTestId('advancing-indicator')).not.toBeInTheDocument();
    expect(screen.getByTestId('play-indicator')).toBeInTheDocument();
  });

  it('reports a Retry as a start the viewer made', () => {
    const onPlay = vi.fn();
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} onPlay={onPlay} />);
    fireEvent.error(videoOf(screen.getByRole('region', { name: 'Debate A' })));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('comes back paused when an Activity shows it again, not playing on by itself', () => {
    const view = (mode: 'visible' | 'hidden') => (
      <React.Activity mode={mode}>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />
      </React.Activity>
    );
    const { rerender } = render(view('visible'));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    rerender(view('hidden'));
    mocks.play.mockClear();

    rerender(view('visible'));
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it('releases its media when it unmounts', () => {
    const { unmount } = render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const player = screen.getByRole('region', { name: 'Debate A' });
    const element = videoOf(player);

    unmount();
    // `releaseVideo`: paused, src removed, then reloaded empty.
    expect(mocks.pause.mock.contexts).toContain(element);
    expect(mocks.load.mock.contexts).toContain(element);
    expect(element).not.toHaveAttribute('src');
  });

  it('pauses, but keeps its source, when hidden by an Activity that leaves the element in place', () => {
    const view = (mode: 'visible' | 'hidden') => (
      <React.Activity mode={mode}>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />
      </React.Activity>
    );
    const { rerender, container } = render(view('visible'));
    const element = container.querySelector('video') as HTMLVideoElement;
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    mocks.pause.mockClear();

    rerender(view('hidden'));
    expect(element.isConnected).toBe(true);
    expect(mocks.pause.mock.contexts).toContain(element);
    expect(element.getAttribute('src')).toContain('/moments/clip-0/content');
  });

  it("keeps its media through StrictMode's rehearsal unmount", () => {
    render(
      <React.StrictMode>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />
      </React.StrictMode>
    );
    const player = screen.getByRole('region', { name: 'Debate A' });
    expect(videoOf(player).getAttribute('src')).toContain('/moments/clip-0/content');
  });

  it('keeps the moment dots outside the slider, as labelled buttons, and seeks with Home and End', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    fireEvent.click(screen.getByRole('button', { name: 'Watch the full debate' }));
    const video = videoOf(screen.getByRole('region', { name: 'Debate A' }));
    Object.defineProperty(video, 'duration', { configurable: true, value: 300 });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: 0 });
    fireEvent.loadedMetadata(video);

    const slider = screen.getByRole('slider', { name: 'Debate position' });
    const dots = screen.getAllByRole('button', { name: /^Jump to moment/ });
    expect(dots).toHaveLength(3);
    for (const dot of dots) {
      expect(slider).not.toContainElement(dot);
      expect(dot).toHaveClass('size-6');
    }

    fireEvent.keyDown(slider, { key: 'End' });
    expect(video.currentTime).toBe(300);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(video.currentTime).toBe(0);
  });

  it('moves focus to the control that replaces expand or close, never to the page', () => {
    render(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} />);
    const expand = screen.getByRole('button', { name: 'Watch the full debate' });
    expand.focus();
    fireEvent.click(expand);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back to moments' }));

    fireEvent.click(screen.getByRole('button', { name: 'Back to moments' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Watch the full debate' }));
  });
});

// GEO-3728: the watch popup plays faster and jumps from its transcript.
describe('DebateMomentsPlayer speed and jumps', () => {
  function renderPlayer(props: Partial<React.ComponentProps<typeof DebateMomentsPlayer>> = {}) {
    const controller = React.createRef<DebateMomentsPlayerHandle>();
    const utils = render(
      <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} controllerRef={controller} {...props} />
    );
    const video = () => videoOf(screen.getByRole('region', { name: 'Debate A' }));
    return { ...utils, controller, video };
  }

  /** The element's metadata arriving for the src it now has, at `seconds` in. */
  function metadata(video: HTMLVideoElement, seconds = 0, duration = 15) {
    Object.defineProperty(video, 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_METADATA });
    Object.defineProperty(video, 'duration', { configurable: true, value: duration });
    Object.defineProperty(video, 'currentTime', { configurable: true, writable: true, value: seconds });
    fireEvent.loadedMetadata(video);
  }

  it('plays at the speed asked for, and puts it back whenever new media resets it', () => {
    const { video, rerender } = renderPlayer({ playbackRate: 2 });
    expect(video().playbackRate).toBe(2);
    expect(video().defaultPlaybackRate).toBe(2);

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    playToEnd(video());
    expect(video().getAttribute('src')).toContain('/moments/clip-1/content');
    // Loading the next clip resets the rate (a browser goes back to the default): it holds.
    video().playbackRate = 1;
    metadata(video());
    expect(video().playbackRate).toBe(2);
    video().playbackRate = 1;
    fireEvent(video(), new Event('playing'));
    expect(video().playbackRate).toBe(2);
    video().playbackRate = 1;
    fireEvent(video(), new Event('ratechange'));
    expect(video().playbackRate).toBe(2);

    rerender(<DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} playbackRate={1.5} />);
    expect(video().playbackRate).toBe(1.5);
    expect(video().defaultPlaybackRate).toBe(1.5);
  });

  it('plays at 1x when no speed is given', () => {
    const { video } = renderPlayer();
    expect(video().playbackRate).toBe(1);
  });

  it('jumps into another moment at a point once its clip is loaded, not from its start first', () => {
    const { controller, video } = renderPlayer();
    act(() => controller.current?.playMomentAt(2, 4_000));
    expect(video().getAttribute('src')).toContain('/moments/clip-2/content');
    expect(mocks.play).not.toHaveBeenCalled();
    metadata(video());
    expect(video().currentTime).toBe(4);
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it('seeks the moment on screen straight away', () => {
    const { controller, video } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(video(), 1);
    act(() => controller.current?.playMomentAt(0, 6_000));
    expect(video().currentTime).toBe(6);
    expect(mocks.play).toHaveBeenCalledTimes(2);
  });

  it('lands only the last of two quick jumps', () => {
    const { controller, video } = renderPlayer();
    act(() => controller.current?.playMomentAt(1, 3_000));
    act(() => controller.current?.playMomentAt(2, 5_000));
    expect(video().getAttribute('src')).toContain('/moments/clip-2/content');
    metadata(video());
    expect(video().currentTime).toBe(5);
  });

  it('never lands a jump on a clip it wasn’t for', () => {
    const { controller, video } = renderPlayer();
    act(() => controller.current?.playMomentAt(1, 3_000));
    // Before its clip loads, the viewer steps on to the next moment.
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    expect(video().getAttribute('src')).toContain('/moments/clip-2/content');
    metadata(video());
    expect(video().currentTime).toBe(0);
  });

  it('drops a jump into a clip the player left before it loaded', () => {
    const { controller, video } = renderPlayer();
    act(() => controller.current?.playMomentAt(1, 3_000));
    fireEvent.click(screen.getByRole('button', { name: 'Next moment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Previous moment' }));
    expect(video().getAttribute('src')).toContain('/moments/clip-1/content');
    metadata(video());
    expect(video().currentTime).toBe(0);
  });

  it('goes back from the full debate to a moment', () => {
    const { controller, video } = renderPlayer();
    act(() => controller.current?.playFullAt(90_000));
    act(() => controller.current?.playMomentAt(1, 2_000));
    expect(video().getAttribute('src')).toContain('/moments/clip-1/content');
    metadata(video());
    expect(video().currentTime).toBe(2);
  });

  it('plays the full debate from a point, from the moments', () => {
    const onModeChange = vi.fn();
    const { controller, video } = renderPlayer({ onModeChange });
    act(() => controller.current?.playFullAt(90_000));
    expect(video().getAttribute('src')).toContain('/final_video/content');
    expect(onModeChange).toHaveBeenLastCalledWith('full');
    metadata(video(), 0, 600);
    expect(video().currentTime).toBe(90);
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it('stays playing when a play is cut short by the next media loading', async () => {
    const { controller, video } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(video(), 1);
    mocks.play.mockImplementationOnce(() => Promise.reject(new DOMException('interrupted', 'AbortError')));
    act(() => controller.current?.playMomentAt(0, 2_000));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
  });

  it('still shows Play when the browser refuses to play', async () => {
    const { controller, video } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(video(), 1);
    mocks.play.mockImplementationOnce(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    act(() => controller.current?.playMomentAt(0, 2_000));
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('never reports a new moment with the last one’s position', () => {
    const onPosition = vi.fn();
    const { video } = renderPlayer({ onPosition });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(video(), 12);
    playToEnd(video());
    const onNext = onPosition.mock.calls.map(([p]) => p).filter(p => p.index === 1);
    expect(onNext.length).toBeGreaterThan(0);
    expect(onNext.every(p => p.clipMs === 0)).toBe(true);
  });

  it('reloads a clip that failed when one of its lines is pressed, then plays from there', () => {
    const { controller, video } = renderPlayer();
    fireEvent.error(video());
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    act(() => controller.current?.playMomentAt(0, 4_000));
    expect(mocks.load).toHaveBeenCalled();
    // Played inside the press, as Retry does, so a phone lets it start.
    expect(mocks.play).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    metadata(video());
    expect(video().currentTime).toBe(4);
  });

  it('reloads a clip that failed mid-play when one of its lines is pressed', () => {
    const { controller, video } = renderPlayer();
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(video(), 2);
    fireEvent.error(video());
    act(() => controller.current?.playMomentAt(0, 4_000));
    expect(mocks.load).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
    metadata(video());
    expect(video().currentTime).toBe(4);
    fireEvent.error(video());
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('reloads a full debate that failed, before or after loading, and plays from the line', () => {
    const { controller, video } = renderPlayer({ moments: [] });
    fireEvent.error(video());
    act(() => controller.current?.playFullAt(90_000));
    expect(mocks.load).toHaveBeenCalled();
    metadata(video(), 0, 600);
    expect(video().currentTime).toBe(90);
    expect(mocks.play).toHaveBeenCalled();

    advance(video(), 95, 600);
    fireEvent.error(video());
    mocks.play.mockClear();
    mocks.load.mockClear();
    act(() => controller.current?.playFullAt(30_000));
    expect(mocks.load).toHaveBeenCalled();
    expect(mocks.play).not.toHaveBeenCalled();
    metadata(video(), 0, 600);
    expect(video().currentTime).toBe(30);
    expect(mocks.play).toHaveBeenCalledTimes(1);
  });

  it('shows a jump on its way while the clip loads, and a press pauses it rather than playing from the start', () => {
    const { controller, video } = renderPlayer();
    act(() => controller.current?.playMomentAt(2, 4_000));
    expect(screen.getByTestId('advancing-indicator')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(mocks.play).not.toHaveBeenCalled();
    expect(screen.getByTestId('play-indicator')).toBeInTheDocument();
    metadata(video());
    expect(video().currentTime).toBe(4);
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it('lets go of a jump still loading when another player starts', () => {
    const controller = React.createRef<DebateMomentsPlayerHandle>();
    render(
      <>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} controllerRef={controller} />
        <DebateMomentsPlayer debateId={DEBATE} label="Debate B" moments={MOMENTS} />
      </>
    );
    act(() => controller.current?.playMomentAt(2, 4_000));
    const b = screen.getByRole('region', { name: 'Debate B' });
    fireEvent.click(within(b).getByRole('button', { name: 'Play' }));
    const a = screen.getByRole('region', { name: 'Debate A' });
    expect(within(a).queryByTestId('advancing-indicator')).not.toBeInTheDocument();
    mocks.play.mockClear();
    metadata(videoOf(a));
    expect(mocks.play).not.toHaveBeenCalled();
  });

  it('reports where a jump is going, not 0, while its media loads', () => {
    const onPosition = vi.fn();
    const { controller, video } = renderPlayer({ onPosition });
    act(() => controller.current?.playMomentAt(2, 4_000));
    // The new clip's load reports 0 before its metadata is in.
    Object.defineProperty(video(), 'readyState', { configurable: true, value: HTMLMediaElement.HAVE_NOTHING });
    Object.defineProperty(video(), 'currentTime', { configurable: true, writable: true, value: 0 });
    fireEvent.timeUpdate(video());
    const toClip2 = onPosition.mock.calls.map(([p]) => p).filter(p => p.index === 2);
    expect(toClip2.length).toBeGreaterThan(0);
    expect(toClip2.every(p => p.clipMs === 4_000)).toBe(true);

    onPosition.mockClear();
    act(() => controller.current?.playFullAt(90_000));
    fireEvent.timeUpdate(video());
    const full = onPosition.mock.calls.map(([p]) => p).filter(p => p.mode === 'full');
    expect(full.length).toBeGreaterThan(0);
    expect(full.every(p => p.fullMs === 90_000)).toBe(true);
  });

  it('keeps its position moving after an Activity hides and shows it in the full debate', () => {
    const onPosition = vi.fn();
    const view = (mode: 'visible' | 'hidden') => (
      <React.Activity mode={mode}>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={[]} onPosition={onPosition} />
      </React.Activity>
    );
    const { rerender } = render(view('visible'));
    const element = () => videoOf(screen.getByRole('region', { name: 'Debate A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(element(), 0, 600);
    element().currentTime = 40;
    fireEvent.timeUpdate(element());
    rerender(view('hidden'));
    rerender(view('visible'));
    // Shown again, it is where it was: no seek back to where the full debate was opened.
    expect(onPosition).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'full', fullMs: 40_000 }));
    // The element kept its media, so no new metadata: it just plays on.
    element().currentTime = 45;
    fireEvent.timeUpdate(element());
    expect(onPosition).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'full', fullMs: 45_000 }));
  });

  it('still jumps straight to a line after an Activity hides and shows it', () => {
    const controller = React.createRef<DebateMomentsPlayerHandle>();
    const view = (mode: 'visible' | 'hidden') => (
      <React.Activity mode={mode}>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} controllerRef={controller} />
      </React.Activity>
    );
    const { rerender } = render(view('visible'));
    const element = () => videoOf(screen.getByRole('region', { name: 'Debate A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(element(), 1);
    rerender(view('hidden'));
    rerender(view('visible'));
    mocks.play.mockClear();
    act(() => controller.current?.playMomentAt(0, 6_000));
    expect(element().currentTime).toBe(6);
    expect(mocks.play).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('advancing-indicator')).not.toBeInTheDocument();
  });

  it('comes back from an Activity as it was left: its place, and a failed clip still failed', () => {
    const onPosition = vi.fn();
    const view = (mode: 'visible' | 'hidden') => (
      <React.Activity mode={mode}>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} onPosition={onPosition} />
      </React.Activity>
    );
    const { rerender } = render(view('visible'));
    const element = () => videoOf(screen.getByRole('region', { name: 'Debate A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(element(), 12);
    rerender(view('hidden'));
    rerender(view('visible'));
    expect(onPosition).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'moments', index: 0, clipMs: 12_000 }));

    fireEvent.error(element());
    rerender(view('hidden'));
    rerender(view('visible'));
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('lets go of a jump still loading when an Activity hides it', () => {
    const controller = React.createRef<DebateMomentsPlayerHandle>();
    const view = (mode: 'visible' | 'hidden') => (
      <React.Activity mode={mode}>
        <DebateMomentsPlayer debateId={DEBATE} label="Debate A" moments={MOMENTS} controllerRef={controller} />
      </React.Activity>
    );
    const { rerender } = render(view('visible'));
    act(() => controller.current?.playMomentAt(2, 4_000));
    expect(screen.getByTestId('advancing-indicator')).toBeInTheDocument();
    rerender(view('hidden'));
    rerender(view('visible'));
    expect(screen.queryByTestId('advancing-indicator')).not.toBeInTheDocument();
    expect(screen.getByTestId('play-indicator')).toBeInTheDocument();
  });

  it('reports where it is on mount and as it plays', () => {
    const onPosition = vi.fn();
    const { video } = renderPlayer({ onPosition });
    expect(onPosition).toHaveBeenLastCalledWith({ mode: 'moments', index: 0, clipMs: 0, fullMs: 0 });
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    advance(video(), 2.5);
    expect(onPosition).toHaveBeenLastCalledWith({ mode: 'moments', index: 0, clipMs: 2_500, fullMs: 0 });
  });
});
