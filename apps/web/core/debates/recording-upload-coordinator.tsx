'use client';

import { useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import cx from 'classnames';

import { capture } from '~/core/analytics';
import { BOTTOM_STACK, useAppBottomInset } from '~/core/app-bottom-inset';
import { Z_LAYER_CLASS } from '~/core/z-layers';

import { SmallButton } from '~/design-system/button';
import { CloseSmall } from '~/design-system/icons/close-small';
import { Text } from '~/design-system/text';

import {
  GeoChatRequestError,
  type GetPrivyIdentityToken,
  type LocalRecordingCompleteRequest,
  type LocalRecordingPartUrl,
  type LocalRecordingUploadRequest,
  type LocalRecordingUploadResponse,
  type ObjectStoreUpload,
  abortLocalRecordingMultipart,
  cancelDebateRecording,
  completeLocalRecordingUpload,
  createLocalRecordingUpload,
  getDebate,
  getLocalRecordingPartUrls,
  resolveCurrentGeoChatUserId,
  retryDebatePhaseBoundaryRequest,
} from './api';
import { DebateUploadProgressBar } from './debate-upload-progress-bar';
import { debateQueryKeys, useDebateActivity, useGeoChatAuth } from './hooks';
import {
  RECORDING_STREAM_ORPHAN_AFTER_MS,
  type RecordingByteSource,
  type StreamedRecordingMultipart,
  blobByteSource,
  isMissingRouteError,
  partRange,
  putRecordingPart,
  recoverOrphanedRecordingStreams,
  uploadRemainingParts,
} from './recording-stream';
import {
  RecordingUploadError,
  recordingStorageHttpError,
  recordingUploadErrorProperties,
} from './recording-upload-errors';
import {
  type DebateRecordingUpload,
  type RecordingUploadTerminalReason,
  debateRecordingUploadId,
  deleteDebateRecordingUpload,
  enqueueDebateRecordingUpload,
  getDebateRecordingUpload,
  isDebateRecordingUploadFailed,
  markDebateRecordingUploadFailed,
  markDebateRecordingUploaded,
  observeDebateRecordingUploads,
  readDebateRecordingUploadBlob,
  readDebateRecordingUploadBytes,
  requeueDebateRecordingParts,
  retryDebateRecordingUploadNow,
  retryFailedDebateRecordingUpload,
  scheduleDebateRecordingRetry,
  setDebateRecordingMultipart,
} from './recording-upload-queue';
import {
  EMPTY_PUBLISH_OPT_OUT_OFFER,
  type PublishOptOutOffer,
  usePublishOptOutRequest,
  useSetPublishOptOutOffer,
  useSetPublishOptOutRequest,
  useThankingDebate,
} from './thanking-debate-store';

const initialRetryDelayMs = 5_000;
const maxRetryDelayMs = 5 * 60_000;

// Upload failures the backend will never resolve on retry. Retrying these keeps the
// "Uploading N debate" banner up forever, so instead we drop the local blob. Transient
// failures (network errors, 5xx, expired auth) are deliberately absent — those must keep
// retrying.
const permanentRecordingUploadErrorCodes = new Set([
  'recording_cancelled', // the opponent cancelled the debate recording
  'recording_not_ready', // the debate was aborted/cancelled and can no longer be finalized
  'invalid_recording', // duration, timestamp, or framerate the backend rejects
  'invalid_recording_mime_type', // an unsupported container the backend rejects
  'recording_upload_missing', // the presigned object never landed in storage
  'recording_upload_size_mismatch', // the stored object no longer matches the completion request
  'recording_upload_type_mismatch',
]);

export function isPermanentRecordingUploadError(error: unknown): boolean {
  return (
    error instanceof GeoChatRequestError &&
    error.status === 400 &&
    error.code !== null &&
    permanentRecordingUploadErrorCodes.has(error.code)
  );
}

/**
 * The recording was cancelled by someone else — the opponent, or this user from another device —
 * and the cancellation has only now reached this device. Nothing about this upload went wrong, so it
 * is reported as such and kept out of any failure rate (GEO-3051).
 */
function isRecordingCancelledElsewhereError(error: unknown): boolean {
  return error instanceof GeoChatRequestError && error.code === 'recording_cancelled';
}

/**
 * How long a failing upload keeps being retried before it is given up on (GEO-3051).
 *
 * Every failure the server does not name as permanent used to retry forever, every five minutes
 * for as long as a tab was open. In production that was three debates producing all 229 retry
 * events and not one terminal one: nothing ever counted the loss, and the banner never came down.
 *
 * Thirty attempts is about two and a half hours of a tab open and online retrying (the backoff
 * reaches its five-minute ceiling by the seventh), and attempts are not made while the browser is
 * offline, so a dropped connection spends none of them. The age limit is R2's: the bucket aborts
 * an unfinished multipart upload after seven days, so a streamed recording older than that cannot
 * be completed whatever the client does. Either way the row is only given up after an attempt has
 * actually failed — a recording is never discarded without being tried.
 */
export const MAX_RECORDING_UPLOAD_ATTEMPTS = 30;
export const MAX_RECORDING_UPLOAD_AGE_MS = 7 * 24 * 60 * 60_000;

export function recordingUploadRetriesExhausted(attemptCount: number, createdAt: number, now = Date.now()): boolean {
  return attemptCount >= MAX_RECORDING_UPLOAD_ATTEMPTS || now - createdAt >= MAX_RECORDING_UPLOAD_AGE_MS;
}

export type { RecordingUploadTerminalReason } from './recording-upload-queue';

/**
 * After this many failed attempts the banner offers to retry now rather than leaving the person to
 * wait out the backoff (GEO-3116). Three is about 35 seconds of failing: past a blip.
 */
export const RECORDING_UPLOAD_RETRY_NOW_AFTER_ATTEMPTS = 3;

/** How long a failed upload, bytes and all, is kept for the person to retry before it is cleared. */
export const FAILED_RECORDING_UPLOAD_KEEP_MS = 30 * 24 * 60 * 60_000;

/**
 * Where "Get help" goes when a recording cannot be uploaded. Geo's public Discord, as linked from
 * geobrowser.io; there is no support address in the app.
 */
export const DEBATE_RECORDING_HELP_URL = 'https://discord.gg/Hcng2pURZ';

/**
 * Where a cancellation was asked for: the claim picker's publishing card, or the upload banner.
 *
 * `thanking_toggle` was the thank-you card's Publish switch, which GEO-3301 removed; the card that
 * replaced it reports as `rematch_card`.
 */
type RecordingCancelSource = 'rematch_card' | 'upload_banner';

/**
 * What the cancel prompt says once geo-chat stops accepting a cancel. Its own refusal reads
 * "through the end of the thank-you period", a screen the viewer no longer sees (GEO-3301).
 */
const RECORDING_CANCEL_TOO_LATE = 'It’s too late to cancel. This debate is already being published.';

type DebateRecordingUploadWaitingReason = 'offline' | 'retry' | 'waiting' | null;

type RecordingUploadDependencies = {
  createUpload: (debateId: string, request: LocalRecordingUploadRequest) => Promise<LocalRecordingUploadResponse>;
  putRecording: (upload: LocalRecordingUploadResponse['upload'], blob: Blob, mimeType: string) => Promise<void>;
  markUploaded: (id: string, filename: string) => Promise<void>;
  completeUpload: (debateId: string, request: LocalRecordingCompleteRequest) => Promise<unknown>;
  deleteUpload: (id: string) => Promise<void>;
  /**
   * The recording's bytes, in memory (GEO-3116). Read only when there is something to send. Without
   * it the row's own `blob` is used, as rows carried before GEO-3116.
   */
  readRecording?: (upload: DebateRecordingUpload) => Promise<Blob>;
  /**
   * The same bytes, read a range at a time: what a streamed upload sends its remaining parts from,
   * so they are never held whole (GEO-2955). Without it they are read whole through `readRecording`.
   */
  readRecordingBytes?: (upload: DebateRecordingUpload) => Promise<RecordingByteSource>;
  /** GEO-2955: the parts of a recording that was streamed during the debate. */
  getPartUrls?: (
    debateId: string,
    filename: string,
    uploadId: string,
    partNumbers: number[]
  ) => Promise<LocalRecordingPartUrl[]>;
  putPart?: (upload: ObjectStoreUpload, body: Blob) => Promise<void>;
  setMultipart?: (id: string, multipart: StreamedRecordingMultipart | null) => Promise<void>;
  requeueParts?: (id: string) => Promise<void>;
  onPartsProgress?: (uploadedBytes: number) => void;
};

export async function processDebateRecordingUpload(
  upload: DebateRecordingUpload,
  dependencies: RecordingUploadDependencies
) {
  const startedAtMs = Math.round(upload.startedAtMs);
  const endedAtMs = Math.round(upload.endedAtMs);
  let filename = upload.filename;
  let multipart = streamedMultipart(upload, dependencies);
  if (upload.stage === 'queued' || !filename) {
    let blob: Blob | null = null;
    if (multipart) {
      const bytes = await recordingBytes(upload, dependencies);
      try {
        await sendRemainingParts(upload, bytes, multipart, dependencies);
        filename = multipart.filename;
      } catch (error) {
        // A geo-chat that has lost the multipart routes since the debate started. When the
        // recording is whole in the queue, send it the old way rather than failing the upload. When
        // only its tail is, the rest is in those parts; wait for the routes to come back.
        if (!isMissingRouteError(error) || bytes.availableFrom > 0) throw error;
        blob = await bytes.read(0, bytes.size);
        multipart = null;
        await dependencies.setMultipart?.(upload.id, null);
        capture('debate_recording_upload_fallback', { debate_id: upload.debateId, reason: 'multipart_route_missing' });
      }
    }
    if (!multipart) {
      blob ??= await recordingBlob(upload, dependencies);
      const target = await dependencies.createUpload(upload.debateId, {
        mime_type: upload.mimeType,
        started_at_ms: startedAtMs,
      });
      await dependencies.putRecording(target.upload, blob, upload.mimeType);
      filename = target.filename;
    }
    await dependencies.markUploaded(upload.id, filename!);
  }

  try {
    await retryDebatePhaseBoundaryRequest(() =>
      dependencies.completeUpload(upload.debateId, {
        filename: filename!,
        mime_type: upload.mimeType,
        started_at_ms: startedAtMs,
        ended_at_ms: endedAtMs,
        duration_seconds: upload.durationSeconds,
        byte_size: upload.byteSize,
        width: upload.width,
        height: upload.height,
        framerate: upload.framerate,
        video_bits_per_second: upload.videoBitsPerSecond,
        ...(multipart ? { multipart_upload_id: multipart.uploadId } : {}),
      })
    );
  } catch (error) {
    // The server listed the parts and something this client believed sent is not there. Forget
    // what it believed, so the retry sends every part again instead of completing the same gap.
    if (multipart && error instanceof GeoChatRequestError && error.code === 'recording_upload_incomplete') {
      await dependencies.requeueParts?.(upload.id);
      capture('debate_recording_parts_requeued', { debate_id: upload.debateId });
    }
    throw error;
  }
  await dependencies.deleteUpload(upload.id);
}

async function recordingBytes(
  upload: DebateRecordingUpload,
  dependencies: RecordingUploadDependencies
): Promise<RecordingByteSource> {
  if (dependencies.readRecordingBytes) return dependencies.readRecordingBytes(upload);
  return blobByteSource(await recordingBlob(upload, dependencies));
}

async function recordingBlob(upload: DebateRecordingUpload, dependencies: RecordingUploadDependencies): Promise<Blob> {
  if (dependencies.readRecording) return dependencies.readRecording(upload);
  if (upload.blob) return upload.blob;
  throw new RecordingUploadError('This browser no longer has a copy of the recording.', 'blob_unreadable');
}

/** The streamed upload to finish, when this row has one and the transport to finish it. */
function streamedMultipart(
  upload: DebateRecordingUpload,
  dependencies: RecordingUploadDependencies
): StreamedRecordingMultipart | null {
  if (!upload.multipart || !dependencies.getPartUrls || !dependencies.putPart) return null;
  return upload.multipart;
}

async function sendRemainingParts(
  upload: DebateRecordingUpload,
  bytes: RecordingByteSource,
  multipart: StreamedRecordingMultipart,
  dependencies: RecordingUploadDependencies
) {
  const progress = { ...multipart, uploadedPartNumbers: [...multipart.uploadedPartNumbers] };
  await uploadRemainingParts(
    bytes,
    multipart,
    {
      getPartUrls: (partFilename, uploadId, partNumbers) =>
        dependencies.getPartUrls!(upload.debateId, partFilename, uploadId, partNumbers),
      putPart: dependencies.putPart!,
      telemetry: { debate_id: upload.debateId, recording_started_at_ms: upload.startedAtMs, upload_phase: 'queued' },
    },
    async (partNumber, uploadedBytes) => {
      progress.uploadedPartNumbers = [...progress.uploadedPartNumbers, partNumber];
      await dependencies.setMultipart?.(upload.id, progress);
      dependencies.onPartsProgress?.(uploadedBytes);
    }
  );
}

/** Bytes of a queued recording already in storage, from the parts streamed during the debate. */
export function streamedRecordingBytes(upload: DebateRecordingUpload): number {
  const multipart = upload.multipart;
  if (!multipart) return 0;
  return multipart.uploadedPartNumbers.reduce((total, partNumber) => {
    const range = partRange(partNumber, multipart.partSize, upload.byteSize);
    return total + Math.max(0, range.end - range.start);
  }, 0);
}

/**
 * Bytes of a queued recording already out. A streamed recording arrives with most of its bytes
 * already out, and a multipart attempt reports whole parts; count whichever is further along.
 */
function sentRecordingBytes(upload: DebateRecordingUpload, live: { id: string; loaded: number } | null): number {
  if (upload.stage === 'uploaded') return upload.byteSize;
  const liveBytes = live?.id === upload.id ? live.loaded : 0;
  return Math.min(Math.max(streamedRecordingBytes(upload), liveBytes), upload.byteSize);
}

/**
 * Bytes out of bytes queued, as a whole percentage. Null once every byte is out: the wait is then
 * finalization, not transfer, and a pinned "100%" would look stuck.
 */
function transferPercent(sentBytes: number, totalBytes: number): number | null {
  return totalBytes === 0 || sentBytes >= totalBytes ? null : Math.round((sentBytes / totalBytes) * 100);
}

export function recordingUploadRetryDelay(attemptCount: number) {
  return Math.min(maxRetryDelayMs, initialRetryDelayMs * 2 ** Math.max(0, attemptCount));
}

/** What this tab knows about an upload's backoff, whether or not IndexedDB took the write. */
type RecordingUploadBackoff = { attemptCount: number; nextAttemptAt: number };

/**
 * When an upload may next be attempted: the later of what the queue row says and what this tab
 * recorded itself (GEO-3105).
 *
 * The row alone is not enough. It is only pushed back by `scheduleDebateRecordingRetry`, and when
 * that write fails — the same broken IndexedDB that failed the attempt, typically — the row goes on
 * saying "due now". A Safari tab then retried 180 times in three seconds. And even when the write
 * lands, the observer that feeds `uploads` reports it a moment later than the next render reads it.
 */
export function recordingUploadDueAt(
  upload: Pick<DebateRecordingUpload, 'nextAttemptAt'>,
  backoff: RecordingUploadBackoff | undefined
): number {
  return Math.max(upload.nextAttemptAt, backoff?.nextAttemptAt ?? 0);
}

function browserOnline() {
  return typeof navigator === 'undefined' || navigator.onLine;
}

export function DebateRecordingUploadCoordinator() {
  const queryClient = useQueryClient();
  const { ready, authenticated, accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const [userId, setUserId] = React.useState<string | null>(null);
  const [uploads, setUploads] = React.useState<DebateRecordingUpload[]>([]);
  const [activeUploadId, setActiveUploadId] = React.useState<string | null>(null);
  const [online, setOnline] = React.useState(() => typeof navigator === 'undefined' || navigator.onLine);
  const [wakeAt, setWakeAt] = React.useState(() => Date.now());
  const [identityRetrySignal, setIdentityRetrySignal] = React.useState(0);
  const [cancelTargetDebateId, setCancelTargetDebateId] = React.useState<string | null>(null);
  // Which control opened the prompt, for analytics. A ref: it only rides along with the target.
  const cancelSourceRef = React.useRef<RecordingCancelSource>('upload_banner');
  const [cancelBusy, setCancelBusy] = React.useState(false);
  const [cancelError, setCancelError] = React.useState<string | null>(null);
  // geo-chat refused a cancel for this debate as past its deadline. Terminal: asking again cannot
  // get a different answer, so the prompt treats it exactly as a window it saw close.
  const [cancelRefusedDebateId, setCancelRefusedDebateId] = React.useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = React.useState<{ id: string; loaded: number } | null>(null);
  // Debates whose recording finished uploading in this session and is still publishable. The queue
  // row is deleted as soon as an upload completes, so nothing else can keep the banner and its
  // cancellation action on screen for the rest of the thank-you period.
  const [uploadedDebateIds, setUploadedDebateIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const [cancelledDebateIds, setCancelledDebateIds] = React.useState<ReadonlySet<string>>(() => new Set());
  const thankingDebate = useThankingDebate();
  const thankingDebateId = thankingDebate?.debateId ?? null;
  const normalizedThankingDebateId = thankingDebateId ? normalizeDebateId(thankingDebateId) : null;
  const isUploadCancelled = React.useCallback(
    (upload: DebateRecordingUpload) => {
      const debateId = normalizeDebateId(upload.debateId);
      return (
        cancelledDebateIds.has(debateId) ||
        (thankingDebate?.recordingCancelled === true && debateId === normalizedThankingDebateId)
      );
    },
    [cancelledDebateIds, normalizedThankingDebateId, thankingDebate?.recordingCancelled]
  );
  // What this tab has decided about an upload's failure since the row was last read (GEO-3116): a
  // reason when it stopped retrying, `null` when the person asked to retry. It decides on its own
  // when the row could not be written — a pre-GEO-3116 Safari row can fail every write.
  const [localFailures, setLocalFailures] = React.useState<ReadonlyMap<string, RecordingUploadTerminalReason | null>>(
    () => new Map()
  );
  const [failedNoticeDismissed, setFailedNoticeDismissed] = React.useState(false);
  const failureReasonOf = React.useCallback(
    (upload: DebateRecordingUpload): RecordingUploadTerminalReason | null => {
      if (localFailures.has(upload.id)) return localFailures.get(upload.id) ?? null;
      return isDebateRecordingUploadFailed(upload) ? (upload.failedReason ?? 'retries_exhausted') : null;
    },
    [localFailures]
  );
  const publishableUploads = React.useMemo(
    () => uploads.filter(upload => !isUploadCancelled(upload)),
    [isUploadCancelled, uploads]
  );
  // Uploads still being attempted, and ones that stopped for good and wait on the person.
  const activeUploads = React.useMemo(
    () => publishableUploads.filter(upload => failureReasonOf(upload) === null),
    [failureReasonOf, publishableUploads]
  );
  const failedUploads = React.useMemo(
    () => publishableUploads.filter(upload => failureReasonOf(upload) !== null),
    [failureReasonOf, publishableUploads]
  );
  // The surface the debate's owner is on (the claim picker's publishing card, since GEO-3301) carries
  // the publish opt-out while it is on screen, so the banner doesn't draw a second control for the
  // same debate (GEO-2773). It still speaks for that debate's
  // upload: the card answers "will this be published?", the banner answers "how much is still
  // going out, and can I close the tab yet?" — and that second question is about the whole queue,
  // the thank-you debate included. Deriving the count from anything narrower is what made the
  // banner disappear for the length of the thank-you period.
  const cardOwnsPublishControl = Boolean(thankingDebate?.showsPublishControl);

  const activeUploadIdRef = React.useRef<string | null>(null);
  const lockRetryAtRef = React.useRef(0);
  // Keyed by upload id. Read on every scheduling decision, so a failed write-back cannot turn the
  // backoff into a hot loop. See `recordingUploadDueAt`.
  const backoffRef = React.useRef(new Map<string, RecordingUploadBackoff>());
  // Uploads the person asked to retry now: due whatever their backoff or row says.
  const retryNowRef = React.useRef(new Set<string>());
  const mountedRef = React.useRef(true);
  const identityAttemptsRef = React.useRef(0);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  React.useEffect(() => {
    if (!ready || !authenticated) {
      // Signing back in starts a new identity resolution, so it shouldn't inherit the
      // backoff the previous session had built up.
      identityAttemptsRef.current = 0;
      setUserId(null);
      setUploads([]);
      setUploadedDebateIds(new Set());
      setCancelledDebateIds(new Set());
      return;
    }
    setUserId(null);
    setUploads([]);
    let cancelled = false;
    let retryTimer: number | null = null;
    void resolveCurrentGeoChatUserId(getPrivyIdentityToken, accountKey)
      .then(id => {
        if (!id) throw new Error('The debate upload user could not be resolved.');
        if (!cancelled) {
          identityAttemptsRef.current = 0;
          setUserId(id);
        }
      })
      .catch(error => {
        console.warn('[DebateRecordingUploadCoordinator] could not resolve user:', error);
        if (!cancelled) {
          // A flat retry interval keeps Privy's token endpoint rate-limited, so it never recovers.
          const delay = recordingUploadRetryDelay(identityAttemptsRef.current);
          identityAttemptsRef.current += 1;
          retryTimer = window.setTimeout(() => setIdentityRetrySignal(current => current + 1), delay);
        }
      });
    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
    };
  }, [accountKey, authenticated, getPrivyIdentityToken, identityRetrySignal, ready]);

  React.useEffect(() => {
    if (!userId) {
      setUploads([]);
      return;
    }
    const subscription = observeDebateRecordingUploads(userId).subscribe({
      next: setUploads,
      error: error => console.warn('[DebateRecordingUploadCoordinator] queue observation failed:', error),
    });
    return () => subscription.unsubscribe();
  }, [userId]);

  // GEO-2955. A tab that died mid-debate left its recording in IndexedDB, chunk by chunk, with no
  // queue row pointing at it. Adopt it once its debate can accept it; see
  // `recoverOrphanedRecordingStreams` for what is recovered and what is discarded.
  React.useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const recover = () =>
      recoverOrphanedRecordingStreams(userId, {
        getDebate: debateId => getDebate(debateId, getPrivyIdentityToken, accountKey),
        hasQueuedUpload: async (streamUserId, debateId) => {
          const queued = await getDebateRecordingUpload(debateRecordingUploadId(streamUserId, debateId));
          return queued ? { multipartUploadId: queued.multipart?.uploadId ?? null } : null;
        },
        enqueue: async (stream, blob) => {
          await enqueueDebateRecordingUpload({
            userId: stream.userId,
            debateId: stream.debateId,
            blob,
            mimeType: stream.mimeType,
            startedAtMs: stream.startedAtMs,
            endedAtMs: stream.lastChunkAtMs,
            durationSeconds: Math.max(1, Math.round((stream.lastChunkAtMs - stream.startedAtMs) / 1_000)),
            width: stream.width,
            height: stream.height,
            framerate: stream.framerate,
            videoBitsPerSecond: stream.videoBitsPerSecond,
            multipart: stream.multipart,
          });
        },
        abortMultipart: (debateId, filename, uploadId) =>
          abortLocalRecordingMultipart(debateId, { filename, upload_id: uploadId }, getPrivyIdentityToken, accountKey),
      }).catch(error => console.warn('[DebateRecordingUploadCoordinator] recording recovery failed:', error));
    void recover();
    // A stream whose debate was still running is looked at again, as is one that only now went
    // quiet long enough to count as orphaned.
    const timer = window.setInterval(() => {
      if (!cancelled) void recover();
    }, RECORDING_STREAM_ORPHAN_AFTER_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [accountKey, getPrivyIdentityToken, userId]);

  // Recording persistence and cancellation can finish in either order at the phase
  // boundary. If a cancelled debate appears in IndexedDB afterward, keep it hidden, never start
  // its upload, and remove the late row as soon as the observer reports it.
  React.useEffect(() => {
    for (const upload of uploads) {
      if (!isUploadCancelled(upload)) continue;
      void deleteDebateRecordingUpload(upload.id).catch(error =>
        console.warn('[DebateRecordingUploadCoordinator] could not remove cancelled upload:', error)
      );
    }
  }, [isUploadCancelled, uploads]);

  // A failed upload keeps its bytes so the person can retry it, but not forever.
  React.useEffect(() => {
    const now = Date.now();
    for (const upload of uploads) {
      if (typeof upload.failedAt !== 'number' || now - upload.failedAt < FAILED_RECORDING_UPLOAD_KEEP_MS) continue;
      void deleteDebateRecordingUpload(upload.id).catch(error =>
        console.warn('[DebateRecordingUploadCoordinator] could not clear an old failed upload:', error)
      );
    }
  }, [uploads]);

  React.useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      setWakeAt(Date.now());
      if (!userId) setIdentityRetrySignal(current => current + 1);
    };
    const handleOffline = () => setOnline(false);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        setWakeAt(Date.now());
        if (!userId) setIdentityRetrySignal(current => current + 1);
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [userId]);

  React.useEffect(() => {
    if (activeUploadId || activeUploads.length === 0) return;
    const nextAttemptAt = Math.min(
      ...activeUploads.map(upload => recordingUploadDueAt(upload, backoffRef.current.get(upload.id)))
    );
    const delay = Math.max(0, nextAttemptAt - Date.now());
    if (delay === 0) return;
    const timer = window.setTimeout(() => setWakeAt(Date.now()), delay);
    return () => window.clearTimeout(timer);
  }, [activeUploadId, activeUploads]);

  React.useEffect(() => {
    // Not gated on `navigator.onLine`. Chrome can report offline on a connection that works, and a
    // recording held back by that waited forever with nothing reported (GEO-3171). An attempt that
    // really is offline fails at once, is classified `offline`, and spends none of the retries.
    if (!userId || activeUploadIdRef.current || Date.now() < lockRetryAtRef.current) return;
    const upload = activeUploads.find(
      candidate =>
        retryNowRef.current.has(candidate.id) ||
        recordingUploadDueAt(candidate, backoffRef.current.get(candidate.id)) <= Date.now()
    );
    if (!upload) return;
    const retryRequested = retryNowRef.current.delete(upload.id);

    activeUploadIdRef.current = upload.id;
    setActiveUploadId(upload.id);
    const dependencies = recordingUploadDependencies(getPrivyIdentityToken, accountKey, loaded => {
      if (mountedRef.current) setUploadProgress({ id: upload.id, loaded });
    });
    const backoffs = backoffRef.current;
    let attemptStage = upload.stage;
    let attemptCount = Math.max(upload.attemptCount, backoffs.get(upload.id)?.attemptCount ?? 0);
    let attemptCreatedAt = upload.retriesStartedAt ?? upload.createdAt;
    void withRecordingUploadLock(async () => {
      const latestUpload = await getDebateRecordingUpload(upload.id);
      if (!latestUpload || latestUpload.userId !== userId) return;
      attemptStage = latestUpload.stage;
      attemptCount = Math.max(latestUpload.attemptCount, backoffs.get(upload.id)?.attemptCount ?? 0);
      attemptCreatedAt = latestUpload.retriesStartedAt ?? latestUpload.createdAt;
      // The row this was picked from can be a stale report of one already pushed back. Hold off
      // until it is due, and remember that here, or the stale report picks it again at once. A retry
      // the person asked for goes ahead regardless: their row may not have taken the new time.
      if (!retryRequested && latestUpload.nextAttemptAt > Date.now()) {
        backoffs.set(upload.id, { attemptCount, nextAttemptAt: latestUpload.nextAttemptAt });
        return;
      }
      if (!retryRequested && isDebateRecordingUploadFailed(latestUpload)) {
        // Stopped for good in another tab since this one last looked; it waits on the person.
        backoffs.set(upload.id, { attemptCount, nextAttemptAt: Number.POSITIVE_INFINITY });
        return;
      }
      await processDebateRecordingUpload(latestUpload, {
        ...dependencies,
        markUploaded: async (id, filename) => {
          await dependencies.markUploaded(id, filename);
          attemptStage = 'uploaded';
          attemptCount = 0;
          // A new stage starts its own backoff, as the row does in `markDebateRecordingUploaded`.
          backoffs.delete(id);
        },
      });
      backoffs.delete(upload.id);
      if (mountedRef.current) {
        setUploadedDebateIds(current => new Set(current).add(normalizeDebateId(latestUpload.debateId)));
      }
      // Auto-publish to the knowledge graph is handled server-side by the debate-acceptor cron
      // sweep (app/api/debates/publish-sweep), so nothing to enqueue here.
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(upload.debateId) });
      void queryClient.invalidateQueries({ queryKey: debateQueryKeys.media(upload.debateId) });
    })
      .then(acquired => {
        if (!acquired) {
          lockRetryAtRef.current = Date.now() + 1_000;
          window.setTimeout(() => setWakeAt(Date.now()), 1_000);
        }
      })
      .catch(async error => {
        const failedAttemptCount = attemptCount + 1;
        const online = browserOnline();
        // One classifier for both events, so a failure has the same code whether it is retried or
        // is the last straw. Never a filename, a URL or media content: see the classifier.
        const errorProperties = recordingUploadErrorProperties(error, { online });
        const permanent = isPermanentRecordingUploadError(error);
        // This browser's copy of the recording cannot be read (GEO-3116). No retry can change that,
        // so it stops at once rather than after thirty attempts and two and a half hours.
        const unreadable = !permanent && errorProperties.error_code === 'blob_unreadable';
        // A failure the browser itself puts down to being offline is never the last straw: the
        // connection coming back is exactly what a retry is for.
        const exhausted =
          !permanent &&
          !unreadable &&
          errorProperties.error_code !== 'offline' &&
          recordingUploadRetriesExhausted(failedAttemptCount, attemptCreatedAt);
        // Stop for failures no retry can fix, and for ones retried past the bound, instead of
        // leaving the banner up forever. What the server refused is dropped; what this device could
        // not deliver is kept, for the person to see and retry (GEO-3116).
        if (permanent || exhausted || unreadable) {
          // The upload is never retried automatically after this, so this is the one place a lost
          // upload can be counted. `recording_cancelled` arrives here too — the opponent's
          // cancellation reaching this device, which the canceller's own event does not see — and
          // is marked as such so it is never read as this device failing.
          const terminalReason: RecordingUploadTerminalReason = isRecordingCancelledElsewhereError(error)
            ? 'opponent_cancelled'
            : unreadable
              ? 'blob_unreadable'
              : exhausted
                ? 'retries_exhausted'
                : 'rejected';
          capture('debate_recording_upload_failed', {
            debate_id: upload.debateId,
            stage: attemptStage,
            attempt_count: failedAttemptCount,
            terminal_reason: terminalReason,
            ...errorProperties,
          });
          if (!permanent) {
            console.warn('[DebateRecordingUploadCoordinator] stopped retrying upload:', {
              uploadId: upload.id,
              debateId: upload.debateId,
              stage: attemptStage,
              attemptCount: failedAttemptCount,
              terminalReason,
              error,
            });
            if (mountedRef.current) setLocalFailures(current => new Map(current).set(upload.id, terminalReason));
            if (mountedRef.current) setFailedNoticeDismissed(false);
            try {
              await markDebateRecordingUploadFailed(upload.id, terminalReason, error);
            } catch (queueError) {
              console.warn('[DebateRecordingUploadCoordinator] could not mark upload failed:', queueError);
            }
          } else {
            try {
              await deleteDebateRecordingUpload(upload.id);
            } catch (queueError) {
              console.warn('[DebateRecordingUploadCoordinator] could not delete unpublishable upload:', queueError);
            }
          }
          // Kept even if the delete failed: this upload is never to be attempted again.
          backoffs.set(upload.id, { attemptCount: failedAttemptCount, nextAttemptAt: Number.POSITIVE_INFINITY });
          return;
        }
        const nextAttemptAt = Date.now() + recordingUploadRetryDelay(attemptCount);
        // Recorded here before the queue write, which can fail on its own (GEO-3105): the backoff
        // must hold either way, since the next render decides from this and the row together.
        backoffs.set(upload.id, { attemptCount: failedAttemptCount, nextAttemptAt });
        // Bounded by the backoff (5s doubling to 5 minutes) and by MAX_RECORDING_UPLOAD_ATTEMPTS.
        capture('debate_recording_upload_retry_scheduled', {
          debate_id: upload.debateId,
          stage: attemptStage,
          attempt_count: failedAttemptCount,
          online,
          ...errorProperties,
        });
        console.warn('[DebateRecordingUploadCoordinator] upload attempt failed:', {
          uploadId: upload.id,
          debateId: upload.debateId,
          stage: attemptStage,
          attemptCount: failedAttemptCount,
          nextAttemptAt,
          error,
        });
        try {
          await scheduleDebateRecordingRetry(upload.id, error, nextAttemptAt);
        } catch (queueError) {
          console.warn('[DebateRecordingUploadCoordinator] could not persist retry state:', queueError);
        }
      })
      .finally(() => {
        activeUploadIdRef.current = null;
        if (mountedRef.current) {
          setActiveUploadId(null);
          setUploadProgress(null);
          setWakeAt(Date.now());
        }
      });
  }, [accountKey, activeUploadId, activeUploads, getPrivyIdentityToken, online, queryClient, userId, wakeAt]);

  // The upload in flight can be one already withdrawn — the cancellation lands while its request
  // is still running — so an id alone doesn't mean the banner has anything to report as moving.
  const uploadActive = activeUploadId !== null && activeUploads.some(upload => upload.id === activeUploadId);
  // Uploads run one at a time, so an upload in flight that isn't a publishable one means every
  // recording left is queued behind it — waiting, whatever their backoff says. The backoff check
  // only decides the case where nothing is uploading at all: then a recording past its next
  // attempt is about to start, and one still backing off is not.
  const waiting =
    !online ||
    (!uploadActive && (activeUploadId !== null || activeUploads.every(upload => upload.nextAttemptAt > Date.now())));
  const latestFailedUpload = activeUploads.reduce<DebateRecordingUpload | null>((latest, upload) => {
    if (!upload.lastError) return latest;
    return !latest || upload.updatedAt > latest.updatedAt ? upload : latest;
  }, null);
  let waitingReason: DebateRecordingUploadWaitingReason = null;
  if (!online) {
    waitingReason = 'offline';
  } else if (waiting) {
    waitingReason = latestFailedUpload ? 'retry' : 'waiting';
  }

  // Opting out of publishing is offered only for the debate the user has just finished, while geo-chat
  // still accepts it, and only from the surface that debate's owner says it is on (the room, then
  // the claim picker). Every other queued upload keeps going. The target is the upload's own id,
  // which is the form the queue and the cancel request use.
  const thankingUpload =
    normalizedThankingDebateId &&
    !thankingDebate?.recordingCancelled &&
    !cancelledDebateIds.has(normalizedThankingDebateId)
      ? (publishableUploads.find(upload => normalizeDebateId(upload.debateId) === normalizedThankingDebateId) ?? null)
      : null;
  // A fast connection can finish the upload before the user reaches the Cancel action. Keep the
  // uploaded debate banner open until thanking ends, since the backend still accepts a cancel.
  // Debates dropped as unpublishable never enter `uploadedDebateIds`, so they get no opt-out.
  const thankingUploadFinished =
    normalizedThankingDebateId !== null &&
    !thankingUpload &&
    !thankingDebate?.recordingCancelled &&
    !cancelledDebateIds.has(normalizedThankingDebateId) &&
    (uploadedDebateIds.has(normalizedThankingDebateId) || Boolean(thankingDebate?.hasUploadedRecording));
  const thankingRecordingPending =
    normalizedThankingDebateId !== null &&
    !thankingUpload &&
    !thankingUploadFinished &&
    Boolean(thankingDebate?.hasPendingLocalRecording) &&
    !thankingDebate?.recordingCancelled &&
    !cancelledDebateIds.has(normalizedThankingDebateId);
  // The surface can stay up past the point geo-chat stops accepting a cancel — the claim picker does
  // (GEO-3301) — and keeps the upload's progress on screen after it. Only the action goes.
  const thankingCancelWindowOpen = thankingDebate?.cancelWindowOpen !== false;
  const cancellableDebateId = !thankingCancelWindowOpen
    ? null
    : (thankingUpload?.debateId ?? (thankingUploadFinished || thankingRecordingPending ? thankingDebateId : null));
  const cancelPromptOpen = cancelTargetDebateId !== null;
  // The prompt can be opened just before geo-chat's deadline and answered after it. The surface
  // that opened it says when the window has closed, and geo-chat says so itself when this tab could
  // not see it (the room, or a skewed clock); past either the prompt says so rather than sending a
  // cancel the server will refuse.
  const cancelPromptTooLate =
    cancelTargetDebateId !== null &&
    ((thankingDebate?.cancelWindowOpen === false &&
      normalizeDebateId(cancelTargetDebateId) === normalizedThankingDebateId) ||
      normalizeDebateId(cancelTargetDebateId) === cancelRefusedDebateId);

  // "Debate uploaded" is the banner's line about the Cancel action beside it — the upload is done
  // and still withdrawable — so it belongs to the banner only while the banner owns that action.
  // While the card does, or once the window has closed and there is no action left (the claim
  // picker keeps reporting the debate past it, GEO-3301), the banner has nothing left to say about
  // a finished upload and falls back to reporting whatever else is still going out, failures
  // included.
  const bannerThankingUploadFinished = !cardOwnsPublishControl && thankingCancelWindowOpen && thankingUploadFinished;
  // Everything still on its way out of this browser, counted as debates rather than queue rows.
  // The thank-you recording is counted before it reaches IndexedDB — persisting the blob takes a
  // moment and the banner has to be up for the whole thank-you period, not from partway through.
  const pendingUploadCount = activeUploads.length + (thankingRecordingPending ? 1 : 0);
  // The one pending recording has not reached the queue yet, so there is no queue state to
  // describe — neither "uploading" nor "waiting" is true of it.
  const preparingOnly = thankingRecordingPending && activeUploads.length === 0;
  // Still failing after a few goes: offer to try now instead of waiting out the backoff. The tab's
  // own count is read too, since a row that cannot be written never counts up.
  const failingAttempts = latestFailedUpload
    ? Math.max(latestFailedUpload.attemptCount, backoffRef.current.get(latestFailedUpload.id)?.attemptCount ?? 0)
    : 0;
  const canRetryNow =
    online && waitingReason === 'retry' && failingAttempts >= RECORDING_UPLOAD_RETRY_NOW_AFTER_ATTEMPTS;
  const failedNotice = failedUploads.length > 0 && !failedNoticeDismissed;
  // A failure is retryable unless the copy itself is gone; then all that is left is to get help.
  const failedRetryable = failedUploads.some(upload => failureReasonOf(upload) !== 'blob_unreadable');

  // The claim picker's publishing card draws the opt-out, so tell it what there is to offer.
  // Published in a layout effect for the same reason the card publishes its side in one: the
  // control and the banner have to agree within a single paint, or one of them shows a state the
  // other has already left.
  // `cancelled` is what this knows and the card's debate query does not yet: the server has
  // accepted the opt-out, whether or not that query has caught up. Without it the card has no way to tell
  // "withdrawn" from "never recorded" until that refetch lands, and drops the row in between.
  const thankingOptedOut =
    normalizedThankingDebateId !== null &&
    (cancelledDebateIds.has(normalizedThankingDebateId) || thankingDebate?.recordingCancelled === true);
  const setPublishOptOutOffer = useSetPublishOptOutOffer();
  const thankingUploadStage: PublishOptOutOffer['upload'] = thankingOptedOut
    ? null
    : thankingRecordingPending
      ? 'preparing'
      : thankingUpload
        ? failureReasonOf(thankingUpload) === null
          ? 'uploading'
          : 'failed'
        : thankingUploadFinished
          ? 'uploaded'
          : null;
  // The finished debate's own share of the queue, not the banner's queue-wide figure: the card
  // speaks for one debate. Null while nothing is measurable yet, as the banner's is.
  const thankingUploadPercent = thankingUpload
    ? transferPercent(sentRecordingBytes(thankingUpload, uploadProgress), thankingUpload.byteSize)
    : null;
  React.useLayoutEffect(() => {
    setPublishOptOutOffer({
      debateId: cancellableDebateId,
      busy: cancelBusy,
      cancelled: thankingOptedOut,
      upload: thankingUploadStage,
      percent: thankingUploadPercent,
    });
  }, [
    cancelBusy,
    cancellableDebateId,
    setPublishOptOutOffer,
    thankingOptedOut,
    thankingUploadPercent,
    thankingUploadStage,
  ]);
  React.useEffect(() => () => setPublishOptOutOffer(EMPTY_PUBLISH_OPT_OUT_OFFER), [setPublishOptOutOffer]);

  // And take up what the card asks for. It opens the same confirmation the banner's Cancel does: a
  // new place for the control, not a new behaviour (GEO-2700 makes an accidental cancel expensive).
  const publishOptOutRequest = usePublishOptOutRequest();
  const setPublishOptOutRequest = useSetPublishOptOutRequest();
  React.useEffect(() => {
    if (!publishOptOutRequest) return;
    // A request for some other debate is one whose moment has passed — the viewer has left the
    // surface it came from — so it is dropped rather than acted on.
    if (normalizeDebateId(publishOptOutRequest) !== normalizedThankingDebateId) {
      setPublishOptOutRequest(null);
      return;
    }
    // Otherwise held until there is something to act on. The queue is read from IndexedDB, so
    // `cancellableDebateId` can still be null on the render the request arrives in; consuming it
    // there would swallow the flick and leave the switch off over a recording still uploading.
    if (cancellableDebateId === null) return;
    setPublishOptOutRequest(null);
    cancelSourceRef.current = 'rematch_card';
    setCancelTargetDebateId(cancellableDebateId);
  }, [cancellableDebateId, normalizedThankingDebateId, publishOptOutRequest, setPublishOptOutRequest]);

  // Only poll debate activity while a banner might show, and hide it while the user is in a
  // live debate — the upload keeps running, it just shouldn't be on screen mid-debate.
  const { data: activity } = useDebateActivity(pendingUploadCount > 0 || thankingUploadFinished);
  const activityDebateId = activity?.debate ? normalizeDebateId(activity.debate.id) : null;
  const inLiveDebate = Boolean(
    activity?.debate &&
    ['connecting', 'preflight', 'in_progress'].includes(activity.debate.status) &&
    activityDebateId !== normalizedThankingDebateId
  );

  // When the banner is showing upload progress, its percentage covers every queued recording.
  const queuedBytes = activeUploads.reduce((total, upload) => total + upload.byteSize, 0);
  const transferredBytes = activeUploads.reduce(
    (transferred, upload) => transferred + sentRecordingBytes(upload, uploadProgress),
    0
  );
  // Once every byte is out, `transferPercent` falls back to the plain in-progress copy.
  //
  // A recording still being written to IndexedDB has no byte size yet, so while one is pending the
  // queue is not the whole of what the bar is counting and any figure off it is already wrong.
  // Indeterminate until its row lands, rather than a percentage that drops when it does.
  const uploadPercent = thankingRecordingPending ? null : transferPercent(transferredBytes, queuedBytes);

  const closeCancelPrompt = React.useCallback(() => {
    if (cancelBusy) return;
    // Backing out is worth counting beside the cancellations: it is how often the prompt talked
    // someone out of it, or was opened by accident.
    if (cancelTargetDebateId) {
      capture('debate_recording_upload_cancel_dismissed', {
        debate_id: cancelTargetDebateId,
        cancel_source: cancelSourceRef.current,
      });
    }
    setCancelTargetDebateId(null);
    setCancelError(null);
  }, [cancelBusy, cancelTargetDebateId]);

  const confirmCancel = React.useCallback(async () => {
    if (!cancelTargetDebateId || cancelPromptTooLate) return;
    const normalizedTargetDebateId = normalizeDebateId(cancelTargetDebateId);
    setCancelBusy(true);
    setCancelError(null);
    try {
      let alreadyCancelled = false;
      try {
        await retryDebatePhaseBoundaryRequest(() =>
          cancelDebateRecording(cancelTargetDebateId, getPrivyIdentityToken, accountKey)
        );
      } catch (error) {
        // Already cancelled or gone on the backend — still drop the local blob below.
        const terminal =
          error instanceof GeoChatRequestError && (error.code === 'recording_cancelled' || error.status === 404);
        if (!terminal) throw error;
        alreadyCancelled = true;
      }
      // Sent once the server has accepted the cancellation, before the best-effort local cleanup,
      // so a storage failure below cannot lose a cancellation that did happen.
      capture('debate_recording_upload_cancelled', {
        debate_id: cancelTargetDebateId,
        cancel_source: cancelSourceRef.current,
        // Whether every byte was already out: cancelling then withdraws a finished upload.
        upload_finished: uploadedDebateIds.has(normalizedTargetDebateId),
        already_cancelled: alreadyCancelled,
      });
      if (mountedRef.current) {
        // The server opt-out is authoritative even if this device cannot clean IndexedDB. Mark it
        // before local cleanup so a storage failure can never make Cancel available again.
        setCancelledDebateIds(current => new Set(current).add(normalizedTargetDebateId));
        setUploadedDebateIds(current => {
          const next = new Set(current);
          next.delete(normalizedTargetDebateId);
          return next;
        });
        void queryClient.invalidateQueries({ queryKey: debateQueryKeys.debate(cancelTargetDebateId) });
        void queryClient.invalidateQueries({ queryKey: debateQueryKeys.media(cancelTargetDebateId) });
        // Cancelling ends the debate and the rematch it anchored. Until activity says so the
        // viewer still reads as mid-flow, which greys out every Debate control on every surface.
        void queryClient.invalidateQueries({ queryKey: debateQueryKeys.activity(accountKey) });
      }
      // The server has refused publication already; this only stops the parts streamed during
      // the debate from sitting in storage until R2's own 7-day cleanup. Best effort.
      for (const upload of uploads) {
        if (!isSameDebateId(upload.debateId, cancelTargetDebateId) || !upload.multipart) continue;
        void abortLocalRecordingMultipart(
          upload.debateId,
          { filename: upload.multipart.filename, upload_id: upload.multipart.uploadId },
          getPrivyIdentityToken,
          accountKey
        ).catch(() => undefined);
      }
      try {
        await Promise.all(
          uploads
            .filter(upload => isSameDebateId(upload.debateId, cancelTargetDebateId))
            .map(upload => deleteDebateRecordingUpload(upload.id))
        );
      } catch {
        throw new Error('Publication was cancelled, but this device could not remove its local recording. Try again.');
      }
      if (mountedRef.current) {
        setCancelTargetDebateId(null);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      // The same deadline, reached on a clock this tab could not see — or from the room, which does
      // not report the window closing.
      if (error instanceof GeoChatRequestError && error.code === 'recording_not_cancellable') {
        setCancelRefusedDebateId(normalizedTargetDebateId);
      } else {
        setCancelError(error instanceof Error ? error.message : 'Could not cancel the upload.');
      }
    } finally {
      if (mountedRef.current) setCancelBusy(false);
    }
  }, [
    accountKey,
    cancelPromptTooLate,
    cancelTargetDebateId,
    getPrivyIdentityToken,
    queryClient,
    uploadedDebateIds,
    uploads,
  ]);

  // Close the prompt only when there is nothing left to cancel. The upload finishing mid-prompt
  // must not close it, since the backend still cancels an uploaded recording.
  React.useEffect(() => {
    if (!cancelTargetDebateId) return;
    const target = normalizeDebateId(cancelTargetDebateId);
    const stillQueued = uploads.some(upload => normalizeDebateId(upload.debateId) === target);
    const stillCancellableFromSnapshot =
      cancellableDebateId !== null && normalizeDebateId(cancellableDebateId) === target;
    if (!stillQueued && !uploadedDebateIds.has(target) && !stillCancellableFromSnapshot) {
      setCancelTargetDebateId(null);
    }
  }, [cancelTargetDebateId, cancellableDebateId, uploadedDebateIds, uploads]);

  const retryNow = React.useCallback(() => {
    for (const upload of activeUploads) {
      const backoff = backoffRef.current.get(upload.id);
      if (!upload.lastError && !backoff) continue;
      // Due now, but the attempts made so far still count towards the bound.
      backoffRef.current.set(upload.id, {
        attemptCount: Math.max(upload.attemptCount, backoff?.attemptCount ?? 0),
        nextAttemptAt: 0,
      });
      retryNowRef.current.add(upload.id);
      void retryDebateRecordingUploadNow(upload.id).catch(error =>
        console.warn('[DebateRecordingUploadCoordinator] could not bring the retry forward:', error)
      );
    }
    setWakeAt(Date.now());
  }, [activeUploads]);

  const retryFailed = React.useCallback(() => {
    const retried = failedUploads.filter(upload => failureReasonOf(upload) !== 'blob_unreadable');
    for (const upload of retried) {
      backoffRef.current.delete(upload.id);
      retryNowRef.current.add(upload.id);
      void retryFailedDebateRecordingUpload(upload.id).catch(error =>
        console.warn('[DebateRecordingUploadCoordinator] could not requeue a failed upload:', error)
      );
    }
    setLocalFailures(current => {
      const next = new Map(current);
      for (const upload of retried) next.set(upload.id, null);
      return next;
    });
    setWakeAt(Date.now());
  }, [failedUploads, failureReasonOf]);

  const bannerVisible = pendingUploadCount > 0 || bannerThankingUploadFinished || failedNotice;
  // The banner sits on the bottom edge of the viewport across its full width, so anything else
  // anchored down there — the assistant launcher and its panel, bottom-opening dropdowns — has to
  // clear it by exactly the banner's height, which both read from `DEBATE_UPLOAD_BANNER_HEIGHT_PX`.
  //
  // Claimed before the early return below, since hooks cannot run conditionally, and gated on the
  // same two conditions that decide whether the banner actually paints.
  useAppBottomInset(
    'debate-upload-banner',
    DEBATE_UPLOAD_BANNER_HEIGHT_PX,
    bannerVisible && !inLiveDebate,
    BOTTOM_STACK.uploadBanner
  );

  if ((!bannerVisible && !cancelPromptOpen) || inLiveDebate) {
    return null;
  }

  return (
    <>
      {bannerVisible && (
        <DebateRecordingUploadBanner
          count={pendingUploadCount}
          preparingOnly={preparingOnly}
          thankingUploadFinished={bannerThankingUploadFinished}
          percent={uploadPercent}
          waitingReason={waitingReason}
          errorMessage={latestFailedUpload?.lastError ?? null}
          onRetryNow={canRetryNow ? retryNow : undefined}
          failedCount={failedNotice ? failedUploads.length : 0}
          onRetryFailed={failedRetryable ? retryFailed : undefined}
          onDismissFailed={() => setFailedNoticeDismissed(true)}
          canCancel={!cardOwnsPublishControl && cancellableDebateId !== null && !cancelPromptOpen}
          onCancel={() => {
            cancelSourceRef.current = 'upload_banner';
            setCancelTargetDebateId(cancellableDebateId);
          }}
        />
      )}
      {cancelPromptOpen && (
        <DebateCancelUploadDialog
          busy={cancelBusy}
          error={cancelPromptTooLate ? RECORDING_CANCEL_TOO_LATE : cancelError}
          canConfirm={!cancelPromptTooLate}
          onConfirm={confirmCancel}
          onClose={closeCancelPrompt}
        />
      )}
    </>
  );
}

/** The upload banner's height, and what it claims from the bottom of the viewport while it shows. */
export const DEBATE_UPLOAD_BANNER_HEIGHT_PX = 40;

export function DebateRecordingUploadBanner({
  count,
  preparingOnly = false,
  thankingUploadFinished = false,
  percent = null,
  waitingReason,
  errorMessage,
  onRetryNow,
  failedCount = 0,
  onRetryFailed,
  onDismissFailed,
  canCancel,
  onCancel,
}: {
  /** Debates still on their way out of this browser, the one being prepared locally included. */
  count: number;
  /** The only thing pending is a recording still being written to IndexedDB — no bytes in flight. */
  preparingOnly?: boolean;
  thankingUploadFinished?: boolean;
  percent?: number | null;
  waitingReason: DebateRecordingUploadWaitingReason;
  errorMessage: string | null;
  /** Offered once a pending upload has failed a few times (GEO-3116): skips the rest of the backoff. */
  onRetryNow?: () => void;
  /** Uploads that stopped retrying and wait on the person (GEO-3116). Shown once nothing is pending. */
  failedCount?: number;
  /** Absent when no failed upload can be retried, because this browser lost its copy. */
  onRetryFailed?: () => void;
  onDismissFailed?: () => void;
  canCancel: boolean;
  onCancel: () => void;
}) {
  const label = `${count} debate${count === 1 ? '' : 's'}`;
  // The failure notice speaks only when nothing is still on its way out: a moving queue is the
  // more urgent thing to say ("keep browser open"), and the notice returns once it is done.
  const showFailed = failedCount > 0 && count === 0 && !(thankingUploadFinished && count === 0);
  let message: string;
  if (showFailed) {
    const failedLabel = `${failedCount} debate${failedCount === 1 ? '' : 's'}`;
    message = onRetryFailed
      ? `${failedLabel} didn’t upload`
      : `${failedLabel} didn’t upload — this browser lost its copy of the recording`;
  } else if (thankingUploadFinished && count === 0) {
    // Nothing left on the wire, and the thank-you debate can still be withdrawn — so the line
    // belongs to the Cancel action beside it. A queue that is still moving outranks it: that is
    // the one thing on screen telling the user this tab still has work to finish.
    message = 'Debate uploaded';
  } else if (preparingOnly) {
    message = 'Preparing debate upload';
  } else if (waitingReason === 'offline') {
    message = `Waiting to upload ${label} — waiting for a connection`;
  } else if (waitingReason === 'retry' && errorMessage) {
    const failure = errorMessage.trim();
    const punctuation = /[.!?]$/.test(failure) ? '' : '.';
    message = `Waiting to upload ${label} — ${failure}${punctuation} Retrying automatically.`;
  } else if (waitingReason) {
    message = `Waiting to upload ${label}`;
  } else {
    message = `Uploading & publishing ${label}`;
  }

  // A bar for work in progress, so it tracks the queue rather than the message: "Debate uploaded"
  // over a queue that is still moving gets one, and an empty queue never does whatever the message
  // says. Preparing is the exception — no bytes are in flight yet, but a recording is on its way
  // into the queue, which is exactly what an indeterminate bar is for.
  const showProgress = preparingOnly || (waitingReason === null && count > 0);
  const progressLabel = preparingOnly ? message : `Uploading and publishing ${label}`;
  // Uploads only make progress while this tab is open. Closing it doesn't lose the recording — the
  // queue is in IndexedDB and resumes on the next visit — but it does park it indefinitely, and
  // the debate stays unpublished until then. The warning follows the count and nothing else,
  // "Debate uploaded" included: that line speaks for the one debate beside the Cancel action,
  // while the queue behind it can still be busy.
  const showKeepBrowserOpen = count > 0;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-x-0 bottom-[var(--app-tab-bar-height,0px)] flex min-w-0 items-center justify-center bg-[#151515] px-4 text-metadata text-white ${Z_LAYER_CLASS.toast}`}
      style={{ height: DEBATE_UPLOAD_BANNER_HEIGHT_PX }}
    >
      {/* Figma centers the progress bar on the viewport with the message and the warning 50px either
          side of it. Equal `1fr` side columns keep the bar dead centre whatever the two labels
          measure — "Uploading & publishing 1 debate" is far wider than "Keep browser open". A phone
          can't afford that: at 320px each side column is 112px, narrower than either label, so at
          `md` (this app's breakpoints are max-width: 767px and below) it drops to a plain row where
          the message truncates and the warning and Cancel stay whole. With no bar there is nothing
          to centre on, so the line and its actions just sit together. */}
      <div
        className={cx(
          'max-w-full min-w-0 items-center justify-center gap-[50px] md:gap-2',
          showProgress ? 'grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] md:flex md:w-auto' : 'flex'
        )}
      >
        {/* A grid item sizes to its content and spills out of its track, so `max-w-full` holds each
            side to its column for `truncate` to act on. */}
        <span className={cx('max-w-full min-w-0 truncate', showProgress && 'justify-self-end')}>{message}</span>
        {showProgress && <DebateUploadProgressBar label={progressLabel} percent={percent} tone="dark" />}
        {(showKeepBrowserOpen || canCancel || showFailed || onRetryNow) && (
          <div
            className={cx('flex max-w-full min-w-0 shrink-0 items-center gap-2', showProgress && 'justify-self-start')}
          >
            {showKeepBrowserOpen && <span className="min-w-0 truncate">Keep browser open</span>}
            {!showFailed && onRetryNow && (
              <SmallButton type="button" variant="ghost" onClick={onRetryNow} className={bannerButtonClassName}>
                Retry now
              </SmallButton>
            )}
            {showFailed && onRetryFailed && (
              <SmallButton type="button" variant="ghost" onClick={onRetryFailed} className={bannerButtonClassName}>
                Retry
              </SmallButton>
            )}
            {showFailed && (
              <a
                href={DEBATE_RECORDING_HELP_URL}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 underline underline-offset-2 hover:text-grey-02"
              >
                Get help
              </a>
            )}
            {showFailed && onDismissFailed && (
              <button
                type="button"
                aria-label="Dismiss"
                onClick={onDismissFailed}
                className="grid size-4 shrink-0 place-items-center rounded-full hover:bg-white/10"
              >
                <CloseSmall />
              </button>
            )}
            {canCancel && (
              <SmallButton type="button" variant="ghost" onClick={onCancel} className={bannerButtonClassName}>
                Cancel
              </SmallButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const bannerButtonClassName =
  'shrink-0 bg-transparent! text-white! hover:border-transparent hover:bg-white/10! hover:text-white! hover:shadow-none focus-visible:border-white focus-visible:shadow-none';

export function DebateCancelUploadDialog({
  busy,
  error,
  canConfirm = true,
  onConfirm,
  onClose,
}: {
  busy: boolean;
  error: string | null;
  /** False once there is nothing a confirmation could still do; `error` says why. */
  canConfirm?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <div className={`fixed inset-0 grid place-items-center bg-black/60 px-4 ${Z_LAYER_CLASS.toast}`}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Don’t want to publish?"
        className="w-full max-w-[370px] rounded-lg bg-white p-5 text-center text-text"
      >
        <div className="flex items-center justify-between gap-2.5">
          {/* Balances the close button so the title stays centered on the card. */}
          <span aria-hidden="true" className="size-4 shrink-0" />
          <Text as="h2" variant="cardEntityTitle" color="text" className="flex-1 text-center leading-none">
            Don’t want to publish?
          </Text>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid size-4 shrink-0 place-items-center rounded-full text-grey-04 hover:bg-grey-01"
          >
            <CloseSmall />
          </button>
        </div>
        <Text as="p" variant="metadata" color="text" className="mt-2">
          This action permanently removes this debate video on behalf of you and your opponent.
        </Text>
        {error && (
          <Text as="p" variant="metadata" color="red-01" className="mt-2">
            {error}
          </Text>
        )}
        <button
          type="button"
          onClick={onConfirm}
          disabled={busy || !canConfirm}
          className="mt-5 flex min-h-7 w-full items-center justify-center rounded-full bg-red-01 px-4 text-metadata text-white transition-colors hover:bg-red-01/90 disabled:opacity-50"
        >
          {busy ? 'Removing...' : 'Delete debate forever'}
        </button>
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          className="mt-5 min-h-7 w-full rounded-full px-4 text-metadata text-grey-04 hover:bg-grey-01 disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

function normalizeDebateId(id: string) {
  return id.replace(/-/g, '').toLowerCase();
}

function isSameDebateId(a: string, b: string) {
  return normalizeDebateId(a) === normalizeDebateId(b);
}

function recordingUploadDependencies(
  getPrivyIdentityToken: GetPrivyIdentityToken,
  accountKey: string | null,
  onProgress?: (loadedBytes: number) => void
): RecordingUploadDependencies {
  return {
    createUpload: (debateId, request) =>
      createLocalRecordingUpload(debateId, request, getPrivyIdentityToken, accountKey),
    putRecording: (upload, blob, mimeType) => putRecording(upload, blob, mimeType, onProgress),
    markUploaded: markDebateRecordingUploaded,
    completeUpload: (debateId, request) =>
      completeLocalRecordingUpload(debateId, request, getPrivyIdentityToken, accountKey),
    deleteUpload: deleteDebateRecordingUpload,
    readRecording: readDebateRecordingUploadBlob,
    readRecordingBytes: readDebateRecordingUploadBytes,
    getPartUrls: (debateId, filename, uploadId, partNumbers) =>
      getLocalRecordingPartUrls(
        debateId,
        { filename, upload_id: uploadId, part_numbers: partNumbers },
        getPrivyIdentityToken,
        accountKey
      ),
    putPart: putRecordingPart,
    setMultipart: setDebateRecordingMultipart,
    requeueParts: requeueDebateRecordingParts,
    onPartsProgress: onProgress,
  };
}

// XHR rather than `fetch`: only XHR reports upload progress, which the banner's percent needs.
function putRecording(
  upload: LocalRecordingUploadResponse['upload'],
  blob: Blob,
  mimeType: string,
  onProgress?: (loadedBytes: number) => void
) {
  const headers = new Headers(upload.headers);
  headers.set('Content-Type', mimeType);

  return new Promise<void>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(upload.method, upload.url);
    headers.forEach((value, key) => request.setRequestHeader(key, value));
    request.upload.onprogress = event => {
      if (event.lengthComputable) onProgress?.(event.loaded);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(recordingStorageHttpError(`Recording upload failed (${request.status})`, request.status));
    };
    // No response at all: the connection, CORS, or a blob the browser could no longer read.
    request.onerror = () => reject(new RecordingUploadError('Recording upload failed.', 'network'));
    // Without these an aborted or timed-out request settles neither way and stalls the queue.
    request.onabort = () => reject(new RecordingUploadError('Recording upload was interrupted.', 'aborted'));
    request.ontimeout = () => reject(new RecordingUploadError('Recording upload timed out.', 'timeout'));
    request.send(blob);
  });
}

async function withRecordingUploadLock(task: () => Promise<void>) {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    let acquired = false;
    await navigator.locks.request('geo:debate-recording-uploader', { ifAvailable: true }, async lock => {
      if (!lock) return;
      acquired = true;
      await task();
    });
    return acquired;
  }
  await task();
  return true;
}
