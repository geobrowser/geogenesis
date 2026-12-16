import { act, renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GeoChatRequestError } from './api';
import {
  SOCIAL_VIDEO_VARIANTS,
  downloadSocialVideo,
  handoffPreparedSocialVideo,
  usePreparedSocialVideo,
} from './social-video-share';

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  share: vi.fn(),
  canShare: vi.fn(),
  downloadClick: vi.fn(),
  mutateUrl: vi.fn(),
}));

vi.mock('~/core/analytics', () => ({ capture: mocks.capture }));
vi.mock('./hooks', () => ({ useDebateMediaArtifactUrl: () => ({ mutate: mocks.mutateUrl }) }));

const preparedFile = new File([new Uint8Array([1, 2, 3])], 'debate-debate-1-social.mp4', {
  type: 'video/mp4',
});

beforeEach(() => {
  vi.resetAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('handoffPreparedSocialVideo', () => {
  it('probes the exact payload it goes on to share', async () => {
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });

    const handoff = handoffPreparedSocialVideo({
      debateId: 'debate-1',
      title: 'Debates are useful',
      file: preparedFile,
      downloadUrl: 'blob:https://geo.test/social-video',
    });

    expect(mocks.canShare).toHaveBeenCalledWith({ title: 'Debates are useful', files: [preparedFile] });
    expect(mocks.share.mock.calls[0][0]).toBe(mocks.canShare.mock.calls[0][0]);
    await expect(handoff).resolves.toBe('native_share');
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
      debate_id: 'debate-1',
      method: 'native_share',
      captions: true,
    });
  });

  // The text rides on both halves or neither — it is part of what the platform is agreeing to.
  it('probes the text alongside the file when one is given', async () => {
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });

    await handoffPreparedSocialVideo({
      debateId: 'debate-1',
      title: 'Debates are useful',
      text: 'Watch the debate on Geo!',
      file: preparedFile,
      downloadUrl: 'blob:https://geo.test/social-video',
    });

    expect(mocks.canShare).toHaveBeenCalledWith({
      title: 'Debates are useful',
      text: 'Watch the debate on Geo!',
      files: [preparedFile],
    });
    expect(mocks.share.mock.calls[0][0]).toBe(mocks.canShare.mock.calls[0][0]);
  });

  // Preston, on production: "Failed to execute 'share' on 'Navigator': Permission denied".
  //
  // `canShare` said yes and `share` refused anyway, which it is allowed to do — the probe answers
  // whether the payload is shareable in principle, not whether this browser will accept it. The
  // click should still hand over the video rather than surfacing a dead end.
  it('falls back to the download when the browser refuses a share it said it could do', async () => {
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockRejectedValue(
      new DOMException("Failed to execute 'share' on 'Navigator': Permission denied", 'NotAllowedError')
    );
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: preparedFile,
        downloadUrl: 'blob:https://geo.test/social-video',
      })
    ).resolves.toBe('download');

    // Reported as a resolved handoff, tagged so the rate of it is visible rather than inferred.
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
      debate_id: 'debate-1',
      method: 'download',
      fell_back_from: 'native_share',
      error_name: 'NotAllowedError',
      captions: true,
    });
  });

  // The one refusal that must not fall back: closing the share sheet is a decision, and quietly
  // downloading the file instead would override it.
  it('does not download when the person cancels the share sheet', async () => {
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockRejectedValue(new DOMException('Share canceled', 'AbortError'));
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: preparedFile,
        downloadUrl: 'blob:https://geo.test/social-video',
      })
    ).rejects.toThrow('Share canceled');
    expect(mocks.capture).not.toHaveBeenCalledWith(
      'debate_social_video_handoff_resolved',
      expect.objectContaining({ method: 'download' })
    );
  });

  it.each([
    ['unsupported', () => false],
    [
      'throwing',
      () => {
        throw new TypeError('Unsupported share payload');
      },
    ],
  ])('downloads when file sharing is %s', async (_label, capabilityProbe) => {
    mocks.canShare.mockImplementation(capabilityProbe);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });
    Object.defineProperty(HTMLAnchorElement.prototype, 'click', {
      configurable: true,
      value: mocks.downloadClick,
    });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: preparedFile,
        downloadUrl: 'blob:https://geo.test/social-video',
      })
    ).resolves.toBe('download');

    expect(mocks.share).not.toHaveBeenCalled();
    expect(mocks.downloadClick).toHaveBeenCalledTimes(1);
    const downloadLink = mocks.downloadClick.mock.instances[0] as HTMLAnchorElement;
    expect(downloadLink.href).toBe('blob:https://geo.test/social-video');
    expect(downloadLink.download).toBe('debate-debate-1-social.mp4');
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
      debate_id: 'debate-1',
      method: 'download',
      captions: true,
    });
  });

  it('rethrows native share cancellation without failure analytics', async () => {
    const cancellation = new DOMException('Cancelled', 'AbortError');
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockRejectedValue(cancellation);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: preparedFile,
        downloadUrl: 'blob:https://geo.test/social-video',
      })
    ).rejects.toBe(cancellation);

    expect(mocks.capture).not.toHaveBeenCalledWith('debate_social_video_handoff_failed', expect.anything());
  });

  // Deliberately unchanged by the fallback: a generic failure might succeed next time, so the
  // error and the retry that reuses the prepared file are still the right answer. Only a refusal a
  // retry cannot change falls back — see the NotAllowedError case above.
  it('reports non-cancellation native share failures and leaves retry to the caller', async () => {
    const failure = new Error('Share service unavailable');
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockRejectedValue(failure);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: preparedFile,
        downloadUrl: 'blob:https://geo.test/social-video',
      })
    ).rejects.toBe(failure);

    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_failed', {
      debate_id: 'debate-1',
      method: 'native_share',
      error_name: 'Error',
      captions: true,
    });
  });

  it('removes the temporary download link and reports a failed fallback download', async () => {
    const failure = new Error('Download blocked');
    mocks.canShare.mockReturnValue(false);
    mocks.downloadClick.mockImplementation(() => {
      throw failure;
    });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });
    Object.defineProperty(HTMLAnchorElement.prototype, 'click', {
      configurable: true,
      value: mocks.downloadClick,
    });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: preparedFile,
        downloadUrl: 'blob:https://geo.test/social-video',
      })
    ).rejects.toBe(failure);

    expect(document.querySelector('a[download="debate-debate-1-social.mp4"]')).toBeNull();
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_failed', {
      debate_id: 'debate-1',
      method: 'download',
      error_name: 'Error',
      captions: true,
    });
  });
});

describe('handoffPreparedSocialVideo with moment files (GEO-3925)', () => {
  const cover = new File([new Uint8Array([137, 80, 78, 71])], 'debate-debate-1-moments-cover.png', {
    type: 'image/png',
  });

  it('offers the cover image to the share sheet and counts it by file, not by captions', async () => {
    mocks.canShare.mockReturnValue(true);
    mocks.share.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: cover,
        downloadUrl: 'blob:https://geo.test/moments-cover',
        variant: 'moments_cover',
      })
    ).resolves.toBe('native_share');

    expect(mocks.canShare).toHaveBeenCalledWith({ title: 'Debates are useful', files: [cover] });
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
      debate_id: 'debate-1',
      method: 'native_share',
      file: 'moments_cover',
    });
  });

  it('downloads the cover image under its PNG name where images cannot be shared', async () => {
    mocks.canShare.mockReturnValue(false);
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: mocks.canShare });
    Object.defineProperty(navigator, 'share', { configurable: true, value: mocks.share });
    Object.defineProperty(HTMLAnchorElement.prototype, 'click', {
      configurable: true,
      value: mocks.downloadClick,
    });

    await expect(
      handoffPreparedSocialVideo({
        debateId: 'debate-1',
        title: 'Debates are useful',
        file: cover,
        downloadUrl: 'blob:https://geo.test/moments-cover',
        variant: 'moments_cover',
      })
    ).resolves.toBe('download');

    expect(mocks.downloadClick).toHaveBeenCalledTimes(1);
    const downloadLink = mocks.downloadClick.mock.instances[0] as HTMLAnchorElement;
    expect(downloadLink.href).toBe('blob:https://geo.test/moments-cover');
    expect(downloadLink.download).toBe('debate-debate-1-moments-cover.png');
    expect(mocks.share).not.toHaveBeenCalled();
    expect(mocks.capture).toHaveBeenCalledWith('debate_social_video_handoff_resolved', {
      debate_id: 'debate-1',
      method: 'download',
      file: 'moments_cover',
    });
  });

  it('names each moment file after its format', () => {
    expect(
      (['moments_9x16', 'moments_4x5', 'moments_cover'] as const).map(variant => {
        const { kind, fileSuffix, extension, contentType } = SOCIAL_VIDEO_VARIANTS[variant];
        return [kind, `debate-1-${fileSuffix}.${extension}`, contentType];
      })
    ).toEqual([
      ['moments_video_vertical', 'debate-1-moments-9x16.mp4', 'video/mp4'],
      ['moments_video_portrait', 'debate-1-moments-4x5.mp4', 'video/mp4'],
      ['moments_cover', 'debate-1-moments-cover.png', 'image/png'],
    ]);
  });
});

describe('downloadSocialVideo', () => {
  it('streams the MP4 and reports determinate byte progress when content length is present', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        controller.enqueue(new Uint8Array([3, 4]));
        controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { 'content-length': '4', 'content-type': 'video/mp4' },
        })
      )
    );
    const progress = vi.fn();

    const blob = await downloadSocialVideo('https://video.test/social.mp4', new AbortController().signal, progress);

    expect(blob.type).toBe('video/mp4');
    expect(blob.size).toBe(4);
    expect(progress.mock.calls.map(([value]) => value)).toEqual([
      { receivedBytes: 0, totalBytes: 4 },
      { receivedBytes: 2, totalBytes: 4 },
      { receivedBytes: 4, totalBytes: 4 },
    ]);
  });

  it('keeps progress indeterminate when content length is unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        })
      )
    );
    const progress = vi.fn();

    const blob = await downloadSocialVideo('https://video.test/social.mp4', new AbortController().signal, progress);

    expect(blob.type).toBe('video/mp4');
    expect(progress.mock.calls.every(([value]) => value.totalBytes === null)).toBe(true);
  });

  // GEO-3925: the moments cover is a PNG, and must not be re-wrapped as an MP4 on its way to the share sheet.
  it('keeps the moments cover typed as a PNG', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { 'content-length': '4', 'content-type': 'application/octet-stream' },
        })
      )
    );

    const blob = await downloadSocialVideo(
      'https://video.test/moments-cover.png',
      new AbortController().signal,
      vi.fn(),
      undefined,
      SOCIAL_VIDEO_VARIANTS.moments_cover.contentType
    );

    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(4);
  });

  it('surfaces failed downloads as retryable preparation errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));

    await expect(
      downloadSocialVideo('https://video.test/social.mp4', new AbortController().signal, vi.fn())
    ).rejects.toThrow('Could not download the social video (503).');
  });

  it('turns browser fetch failures into an actionable preparation error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(
      downloadSocialVideo('https://video.test/social.mp4', new AbortController().signal, vi.fn())
    ).rejects.toThrow('Could not download the social video. Check your connection and try again.');
  });

  it('rejects an empty or truncated successful response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array([1, 2]), {
          status: 200,
          headers: { 'content-length': '4', 'content-type': 'video/mp4' },
        })
      )
    );

    await expect(
      downloadSocialVideo('https://video.test/social.mp4', new AbortController().signal, vi.fn())
    ).rejects.toThrow('The social video download was incomplete.');
  });

  it('turns a stalled request into a retryable preparation error', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string | URL | Request, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        });
      })
    );

    const download = downloadSocialVideo('https://video.test/social.mp4', new AbortController().signal, vi.fn(), 1_000);
    const rejection = expect(download).rejects.toThrow(
      'Video preparation stalled. Check your connection and try again.'
    );

    await vi.advanceTimersByTimeAsync(1_000);
    await rejection;
  });
});

describe('usePreparedSocialVideo when the file is gone (GEO-3925)', () => {
  const answer = (call: number, error: Error) =>
    act(() => {
      mocks.mutateUrl.mock.calls[call][1].onError(error);
    });
  const gone = () => new GeoChatRequestError('Not found', 'media_artifact_not_found', 404);

  it('calls the latest onMissing once for each 404 on the file URL, and for nothing else', () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { result, rerender } = renderHook(
      ({ onMissing }) =>
        usePreparedSocialVideo('debate-1', {
          enabled: true,
          includePreview: false,
          variant: 'moments_9x16',
          onMissing,
        }),
      { initialProps: { onMissing: first } }
    );
    // A new callback each render neither asks for the URL again nor is missed.
    rerender({ onMissing: latest });
    expect(mocks.mutateUrl).toHaveBeenCalledTimes(1);
    expect(mocks.mutateUrl.mock.calls[0][0]).toEqual({
      debateId: 'debate-1',
      request: { kind: 'moments_video_vertical' },
    });

    answer(0, gone());
    expect(result.current.status).toBe('error');
    expect(latest).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();

    act(() => result.current.retry());
    answer(1, new GeoChatRequestError('Server error', 'internal', 500));
    expect(result.current.status).toBe('error');
    expect(latest).toHaveBeenCalledTimes(1);

    act(() => result.current.retry());
    answer(2, gone());
    expect(latest).toHaveBeenCalledTimes(2);
  });

  it('ignores a 404 for a request it has already let go', () => {
    const onMissing = vi.fn();
    const { rerender } = renderHook(
      ({ enabled }) =>
        usePreparedSocialVideo('debate-1', { enabled, includePreview: false, variant: 'moments_cover', onMissing }),
      { initialProps: { enabled: true } }
    );
    rerender({ enabled: false });
    answer(0, gone());
    expect(onMissing).not.toHaveBeenCalled();
  });
});
