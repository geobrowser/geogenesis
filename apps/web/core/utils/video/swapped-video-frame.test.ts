import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderSwappedVideo } from './swapped-video-frame';

/**
 * A paused clip at rest (the claim page's lead, any tap-to-play card): Chrome reports its first frame
 * at `loadeddata` before it can be drawn, so the canvas must paint again on the frame it presents.
 */
function fakeVideo() {
  const video = document.createElement('video');
  const frameCallbacks: Array<() => void> = [];
  Object.defineProperties(video, {
    paused: { configurable: true, get: () => true },
    readyState: { configurable: true, get: () => 2 },
    videoWidth: { configurable: true, get: () => 480 },
    videoHeight: { configurable: true, get: () => 578 },
  });
  Object.assign(video, {
    requestVideoFrameCallback: (callback: () => void) => frameCallbacks.push(callback),
    cancelVideoFrameCallback: () => {},
  });
  return { video, presentFrame: () => frameCallbacks.splice(0).forEach(callback => callback()) };
}

function fakeCanvas() {
  const canvas = document.createElement('canvas');
  Object.defineProperties(canvas, {
    clientWidth: { configurable: true, get: () => 400 },
    clientHeight: { configurable: true, get: () => 500 },
  });
  return canvas;
}

describe('renderSwappedVideo', () => {
  afterEach(() => vi.restoreAllMocks());

  it('paints a paused clip again on the frame it presents', () => {
    const draws: unknown[] = [];
    const context = { fillStyle: '', fillRect: () => {}, drawImage: (source: unknown) => draws.push(source) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D
    );
    const { video, presentFrame } = fakeVideo();
    const stop = renderSwappedVideo(video, fakeCanvas(), 'cover');

    const drawsOfVideo = () => draws.filter(source => source === video).length;
    const before = drawsOfVideo();
    presentFrame();
    expect(drawsOfVideo()).toBe(before + 1);
    stop();
  });
});
