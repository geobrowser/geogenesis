'use client';

import * as React from 'react';

import { type AnalyticsEventName, capture } from '~/core/analytics';
import { errorName } from '~/core/utils/error-name';

import { type DebateMediaArtifactKind, GeoChatRequestError } from './api';
import { useDebateMediaArtifactUrl } from './hooks';

type PreparationStatus = 'preparing' | 'ready' | 'error';

export type SocialVideoHandoffMethod = 'native_share' | 'download';

/**
 * Every file the download step offers: the full debate with or without spoken-word captions
 * (GEO-3442), and the moments reel as a 9:16 video, a 4:5 video and a cover image (GEO-3925).
 */
export type SocialVideoVariant = 'captioned' | 'uncaptioned' | 'moments_9x16' | 'moments_4x5' | 'moments_cover';

export type SocialVideoVariantSpec = {
  kind: DebateMediaArtifactKind;
  fileSuffix: string;
  contentType: 'video/mp4' | 'image/png';
  extension: 'mp4' | 'png';
  /** What the copy calls the file: "Could not prepare the image." */
  noun: 'video' | 'image';
  /**
   * Properties every share event for this file carries. The two full-debate files keep the
   * `captions` flag they always sent; the moment files are told apart by `file`.
   */
  analytics: { captions: boolean } | { file: 'moments_9x16' | 'moments_4x5' | 'moments_cover' };
};

/** Everything that differs between the share files: the artifact, the file and the analytics properties. */
export const SOCIAL_VIDEO_VARIANTS = {
  captioned: {
    kind: 'social_video',
    fileSuffix: 'social',
    contentType: 'video/mp4',
    extension: 'mp4',
    noun: 'video',
    analytics: { captions: true },
  },
  uncaptioned: {
    kind: 'social_video_uncaptioned',
    fileSuffix: 'social-no-captions',
    contentType: 'video/mp4',
    extension: 'mp4',
    noun: 'video',
    analytics: { captions: false },
  },
  moments_9x16: {
    kind: 'moments_video_vertical',
    fileSuffix: 'moments-9x16',
    contentType: 'video/mp4',
    extension: 'mp4',
    noun: 'video',
    analytics: { file: 'moments_9x16' },
  },
  moments_4x5: {
    kind: 'moments_video_portrait',
    fileSuffix: 'moments-4x5',
    contentType: 'video/mp4',
    extension: 'mp4',
    noun: 'video',
    analytics: { file: 'moments_4x5' },
  },
  moments_cover: {
    kind: 'moments_cover',
    fileSuffix: 'moments-cover',
    contentType: 'image/png',
    extension: 'png',
    noun: 'image',
    analytics: { file: 'moments_cover' },
  },
} as const satisfies Record<SocialVideoVariant, SocialVideoVariantSpec>;

export const MOMENT_VARIANTS = [
  'moments_9x16',
  'moments_4x5',
  'moments_cover',
] as const satisfies readonly SocialVideoVariant[];

export function isMomentVariant(variant: SocialVideoVariant): variant is (typeof MOMENT_VARIANTS)[number] {
  return (MOMENT_VARIANTS as readonly SocialVideoVariant[]).includes(variant);
}

export type PreparedSocialVideo = {
  status: PreparationStatus;
  previewUrl: string | null;
  previewFailed: boolean;
  file: File | null;
  playbackUrl: string | null;
  downloadUrl: string | null;
  progressPercent: number | null;
  error: string | null;
  retry: () => void;
};

type DownloadProgress = {
  receivedBytes: number;
  totalBytes: number | null;
};

const SOCIAL_VIDEO_DOWNLOAD_STALL_TIMEOUT_MS = 30_000;

const EMPTY_PREPARED_SOCIAL_VIDEO: Omit<PreparedSocialVideo, 'retry'> = {
  status: 'preparing',
  previewUrl: null,
  previewFailed: false,
  file: null,
  playbackUrl: null,
  downloadUrl: null,
  progressPercent: null,
  error: null,
};

export function usePreparedSocialVideo(
  debateId: string,
  {
    enabled,
    includePreview,
    variant: variantName = 'captioned',
    onMissing,
  }: {
    enabled: boolean;
    includePreview: boolean;
    variant?: SocialVideoVariant;
    /**
     * Called once for each `404` on the file's URL: the server no longer has it (a moment file
     * replaced by a newer cut). Read through a ref, so a new callback each render doesn't refetch.
     */
    onMissing?: () => void;
  }
): PreparedSocialVideo {
  const previewArtifact = useDebateMediaArtifactUrl();
  const videoArtifact = useDebateMediaArtifactUrl();
  const previewMutateRef = React.useRef(previewArtifact.mutate);
  const videoMutateRef = React.useRef(videoArtifact.mutate);
  const playbackDebateIdRef = React.useRef<string | null>(null);
  const onMissingRef = React.useRef(onMissing);
  const [retryCount, setRetryCount] = React.useState(0);
  const [state, setState] = React.useState<Omit<PreparedSocialVideo, 'retry'>>(EMPTY_PREPARED_SOCIAL_VIDEO);

  React.useEffect(() => {
    previewMutateRef.current = previewArtifact.mutate;
  }, [previewArtifact.mutate]);

  React.useEffect(() => {
    videoMutateRef.current = videoArtifact.mutate;
  }, [videoArtifact.mutate]);

  React.useEffect(() => {
    onMissingRef.current = onMissing;
  }, [onMissing]);

  React.useEffect(() => {
    if (!enabled) {
      playbackDebateIdRef.current = null;
      setState(EMPTY_PREPARED_SOCIAL_VIDEO);
      return;
    }

    const variant: SocialVideoVariantSpec = SOCIAL_VIDEO_VARIANTS[variantName];
    let active = true;
    let downloadUrl: string | null = null;
    const controller = new AbortController();
    const retainPlayback = playbackDebateIdRef.current === debateId;
    playbackDebateIdRef.current = debateId;
    setState(current => ({
      status: 'preparing',
      previewUrl: retainPlayback ? current.previewUrl : null,
      previewFailed: false,
      file: null,
      playbackUrl: retainPlayback ? current.playbackUrl : null,
      downloadUrl: null,
      progressPercent: null,
      error: null,
    }));

    if (includePreview) {
      previewMutateRef.current(
        { debateId, request: { kind: 'social_preview_image' } },
        {
          onSuccess: response => {
            if (active) setState(current => ({ ...current, previewUrl: response.upload.url }));
          },
          onError: () => {
            if (!active) return;
            captureSocialVideoEvent('debate_social_video_preparation_failed', {
              debate_id: debateId,
              stage: 'preview_url',
              ...variant.analytics,
            });
            setState(current => ({ ...current, previewFailed: true }));
          },
        }
      );
    }

    videoMutateRef.current(
      { debateId, request: { kind: variant.kind } },
      {
        onSuccess: response => {
          if (!active) return;
          setState(current => (current.playbackUrl ? current : { ...current, playbackUrl: response.upload.url }));
          void downloadSocialVideo(
            response.upload.url,
            controller.signal,
            progress => {
              if (!active) return;
              const progressPercent = progress.totalBytes
                ? Math.min(100, Math.round((progress.receivedBytes / progress.totalBytes) * 100))
                : null;
              setState(current =>
                current.progressPercent === progressPercent ? current : { ...current, progressPercent }
              );
            },
            undefined,
            variant.contentType
          )
            .then(blob => {
              if (!active) return;
              const file = new File([blob], `debate-${debateId}-${variant.fileSuffix}.${variant.extension}`, {
                type: variant.contentType,
                lastModified: Date.now(),
              });
              downloadUrl = URL.createObjectURL(file);
              setState(current => ({
                ...current,
                status: 'ready',
                file,
                downloadUrl,
                progressPercent: 100,
                error: null,
              }));
            })
            .catch(error => {
              if (!active || isAbortError(error)) return;
              captureSocialVideoEvent('debate_social_video_preparation_failed', {
                debate_id: debateId,
                stage: 'video_download',
                error_name: errorName(error),
                ...variant.analytics,
              });
              setState(current => ({
                ...current,
                status: 'error',
                error: error instanceof Error ? error.message : 'Could not prepare the social video.',
              }));
            });
        },
        onError: error => {
          if (!active) return;
          captureSocialVideoEvent('debate_social_video_preparation_failed', {
            debate_id: debateId,
            stage: 'video_url',
            error_name: errorName(error),
            ...variant.analytics,
          });
          setState(current => ({
            ...current,
            status: 'error',
            error: error instanceof Error ? error.message : 'Could not prepare the social video.',
          }));
          if (error instanceof GeoChatRequestError && error.status === 404) onMissingRef.current?.();
        },
      }
    );

    return () => {
      active = false;
      controller.abort();
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    };
  }, [variantName, debateId, enabled, includePreview, retryCount]);

  return {
    ...state,
    retry: () => setRetryCount(count => count + 1),
  };
}

export async function handoffPreparedSocialVideo({
  debateId,
  title,
  text,
  file,
  downloadUrl,
  variant = 'captioned',
}: {
  debateId: string;
  title: string;
  text?: string;
  /** A video, or the moments cover PNG: the share sheet is offered whatever the browser accepts. */
  file: File;
  downloadUrl: string;
  variant?: SocialVideoVariant;
}): Promise<SocialVideoHandoffMethod> {
  const { analytics }: SocialVideoVariantSpec = SOCIAL_VIDEO_VARIANTS[variant];
  const payload = socialVideoShareData({ title, text, file });
  const method = getPreparedSocialVideoHandoffMethod(payload);

  try {
    if (method === 'native_share') {
      try {
        const sharePromise = navigator.share(payload);
        await sharePromise;
      } catch (error) {
        // `navigator.canShare({ files })` chose this path, but it is a *hint* — it answers whether
        // the data is shareable in principle, not whether this browser will actually accept it. So
        // `share()` can still refuse, and Preston hit exactly that: "Failed to execute 'share' on
        // 'Navigator': Permission denied".
        //
        // Static causes were ruled out before adding this: the click reaches `share()` with no
        // intervening await, so transient activation is intact, and no `Permissions-Policy` header
        // is set anywhere (`web-share` is policy-gated, and a block reads as this same error). What
        // remains is the browser refusing a file share it said it could do.
        if (isAbortError(error)) throw error; // They closed the share sheet. Respect that.

        // Only a refusal a retry cannot change falls back. This distinction is the whole of the
        // change: the existing behaviour — surface the error, keep a retry that reuses the prepared
        // file — is right for a transient failure and is deliberately left alone. It is wrong only
        // where retrying reproduces the same refusal forever, which is what a capability rejection
        // does: the retry button then looks like a remedy and is a dead end.
        if (!isUnretryableShareError(error)) throw error;

        downloadPreparedVideo(downloadUrl, file.name);
        captureSocialVideoEvent('debate_social_video_handoff_resolved', {
          debate_id: debateId,
          method: 'download',
          // So the rate of this is visible rather than inferred from an absence of share events.
          fell_back_from: 'native_share',
          error_name: errorName(error),
          ...analytics,
        });
        return 'download';
      }
    } else {
      downloadPreparedVideo(downloadUrl, file.name);
    }

    captureSocialVideoEvent('debate_social_video_handoff_resolved', {
      debate_id: debateId,
      method,
      ...analytics,
    });
    return method;
  } catch (error) {
    if (!isAbortError(error)) {
      captureSocialVideoEvent('debate_social_video_handoff_failed', {
        debate_id: debateId,
        method,
        error_name: errorName(error),
        ...analytics,
      });
    }
    throw error;
  }
}

export function socialVideoShareData({ title, text, file }: { title: string; text?: string; file: File }): ShareData {
  return text ? { title, text, files: [file] } : { title, files: [file] };
}

/** Whether this browser will take that exact payload — the same object the share will use. */
export function getPreparedSocialVideoHandoffMethod(data: ShareData): SocialVideoHandoffMethod {
  if (typeof navigator === 'undefined') return 'download';
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return 'download';
  try {
    return navigator.canShare(data) ? 'native_share' : 'download';
  } catch {
    return 'download';
  }
}

export async function downloadSocialVideo(
  url: string,
  signal: AbortSignal,
  onProgress: (progress: DownloadProgress) => void,
  stallTimeoutMs = SOCIAL_VIDEO_DOWNLOAD_STALL_TIMEOUT_MS,
  /** The file's type: the moments cover is a PNG, every other share file an MP4. */
  contentType: SocialVideoVariantSpec['contentType'] = 'video/mp4'
): Promise<Blob> {
  const requestController = new AbortController();
  let stalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  const abortRequest = () => requestController.abort(signal.reason);
  const resetStallTimer = () => {
    if (stallTimer !== null) clearTimeout(stallTimer);
    stallTimer = setTimeout(
      () => {
        stalled = true;
        requestController.abort();
      },
      Math.max(1, stallTimeoutMs)
    );
  };

  if (signal.aborted) abortRequest();
  else signal.addEventListener('abort', abortRequest, { once: true });
  resetStallTimer();

  try {
    const response = await fetch(url, { signal: requestController.signal });
    resetStallTimer();
    if (!response.ok) {
      throw new Error(`Could not download the social video (${response.status}).`);
    }

    const totalBytesHeader = response.headers.get('content-length');
    const parsedTotalBytes = totalBytesHeader ? Number(totalBytesHeader) : Number.NaN;
    const totalBytes = Number.isFinite(parsedTotalBytes) && parsedTotalBytes > 0 ? parsedTotalBytes : null;
    onProgress({ receivedBytes: 0, totalBytes });

    if (!response.body) {
      const blob = await response.blob();
      assertCompleteVideoDownload(blob.size, totalBytes);
      onProgress({ receivedBytes: blob.size, totalBytes });
      return blob.type === contentType ? blob : new Blob([blob], { type: contentType });
    }

    reader = response.body.getReader();
    const chunks: ArrayBuffer[] = [];
    let receivedBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      resetStallTimer();
      if (!value) continue;
      const chunk = new Uint8Array(value.byteLength);
      chunk.set(value);
      chunks.push(chunk.buffer);
      receivedBytes += value.byteLength;
      onProgress({ receivedBytes, totalBytes });
    }

    assertCompleteVideoDownload(receivedBytes, totalBytes);
    return new Blob(chunks, { type: contentType });
  } catch (error) {
    if (stalled) throw new Error('Video preparation stalled. Check your connection and try again.');
    if (error instanceof TypeError) {
      throw new Error('Could not download the social video. Check your connection and try again.');
    }
    throw error;
  } finally {
    if (stallTimer !== null) clearTimeout(stallTimer);
    signal.removeEventListener('abort', abortRequest);
    reader?.releaseLock();
  }
}

export function isAbortError(error: unknown): boolean {
  return errorName(error) === 'AbortError';
}

/**
 * Share refusals that a retry cannot change.
 *
 * `NotAllowedError` is the browser declining the capability — a policy block, or a platform that
 * cannot share files despite `canShare` saying it could. `NotSupportedError` is the same shape.
 * Either way the next attempt refuses identically, so offering a retry offers nothing.
 *
 * Everything else keeps the existing retry path, because it might succeed.
 */
const UNRETRYABLE_SHARE_ERROR_NAMES = new Set(['NotAllowedError', 'NotSupportedError']);

export function isUnretryableShareError(error: unknown): boolean {
  return UNRETRYABLE_SHARE_ERROR_NAMES.has(errorName(error));
}

export function captureSocialVideoEvent(eventName: AnalyticsEventName, properties: Record<string, unknown>) {
  try {
    capture(eventName, properties);
  } catch {
    // Analytics is best-effort and must not change preparation or sharing semantics.
  }
}

export function downloadPreparedVideo(url: string, filename: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

function assertCompleteVideoDownload(receivedBytes: number, totalBytes: number | null) {
  if (receivedBytes <= 0 || (totalBytes !== null && receivedBytes !== totalBytes)) {
    throw new Error('The social video download was incomplete.');
  }
}
