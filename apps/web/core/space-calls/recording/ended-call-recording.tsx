'use client';

import * as React from 'react';

import type { CallRecordingState } from '~/core/debates/api';
import { lobbyErrorMessage } from '~/core/debates/lobbies/lobby-format';
import type { LobbyPageView } from '~/core/debates/lobbies/lobby-view';
import { HubPillButton } from '~/core/debates/matchmaking/hub-pill-button';

import { Text } from '~/design-system/text';

import { CallRecordingPlayer } from './call-recording-player';
import { canManageCallRecording, useFlaggedCallRecording } from './call-recording-room';
import { usePollWhileProcessing, usePublishCallRecording } from './hooks';

export const ENDED_CALL_RECORDING_COPY = {
  title: 'Recording',
  none: 'This call wasn’t recorded.',
  processing: 'The recording is processing. It will play here when it’s ready.',
  failed: 'The recording failed. There’s nothing to play.',
  neverStarted: 'Recording never started, so there’s nothing to play.',
  interrupted: 'Recording stopped early. What was recorded is kept.',
  roomClosed: 'Recording stopped when everyone left. What was recorded is kept.',
  limitReached: 'Recording reached its time limit. What was recorded is kept.',
  published: 'Published: anyone can watch it here and on Explore.',
  unpublished: 'Unpublished: only the space’s editors can watch it.',
  publish: 'Publish',
  unpublish: 'Unpublish',
  publishFailed: 'Could not change this. Try again.',
} as const;

type Visible = { recording: CallRecordingState; editor: boolean };

/**
 * What the viewer may see: editors everything, everyone else a published recording only. geo-chat
 * reports an unpublished one as `off` to non-editors, which shows nothing.
 */
export function visibleEndedRecording(recording: CallRecordingState | null, editor: boolean): Visible | null {
  if (!recording) return null;
  if (editor) return { recording, editor };
  return recording.published && recording.status !== 'off' ? { recording, editor } : null;
}

/** What the viewer may see of an ended call's recording, read again while it processes. */
export function useEndedCallRecording(lobby: LobbyPageView): Visible | null {
  const recording = useFlaggedCallRecording(lobby);
  usePollWhileProcessing(lobby.lobby_id, recording?.status === 'processing');
  return visibleEndedRecording(recording, canManageCallRecording(lobby));
}

/** An editor may publish it: it exists and did not fail. */
export function canPublishEndedRecording({ recording, editor }: Visible) {
  return editor && recording.status !== 'off' && recording.status !== 'failed';
}

/**
 * An ended call's recording (GEO-3421), under its closed card: the player, its processing or
 * failed state, and an editor's publish toggle.
 */
export function EndedCallRecording({ lobby }: { lobby: LobbyPageView }) {
  const visible = useEndedCallRecording(lobby);
  if (!visible) return null;

  return (
    <section
      aria-label={ENDED_CALL_RECORDING_COPY.title}
      className="flex w-full max-w-3xl flex-col gap-3"
      data-testid="ended-call-recording"
    >
      <EndedRecordingBody callId={lobby.lobby_id} recording={visible.recording} />
      {canPublishEndedRecording(visible) ? (
        <PublishToggle callId={lobby.lobby_id} published={visible.recording.published} />
      ) : null}
    </section>
  );
}

export function EndedRecordingBody({
  callId,
  recording,
  poster,
}: {
  callId: string;
  recording: CallRecordingState;
  /** A still to show behind a centred play button; signs the video only once played. */
  poster?: string | null;
}) {
  const interrupted =
    recording.end_reason === 'interrupted' ? <Note>{interruptedMessage(recording.end_detail)}</Note> : null;
  switch (recording.status) {
    case 'off':
    case 'recording':
      // `recording` on an ended call is momentary: ending stops it.
      return (
        <Note>
          {recording.status === 'off' ? ENDED_CALL_RECORDING_COPY.none : ENDED_CALL_RECORDING_COPY.processing}
        </Note>
      );
    case 'failed':
      return (
        <Note>
          {recording.end_reason === 'start_failed'
            ? ENDED_CALL_RECORDING_COPY.neverStarted
            : ENDED_CALL_RECORDING_COPY.failed}
        </Note>
      );
    case 'processing':
      return (
        <>
          <div
            role="status"
            className="flex aspect-video w-full items-center justify-center rounded-xl bg-grey-01 p-4 text-center"
          >
            <Text as="p" variant="metadata" color="grey-04">
              {ENDED_CALL_RECORDING_COPY.processing}
            </Text>
          </div>
          {interrupted}
        </>
      );
    case 'ready':
      return (
        <>
          {poster === undefined ? (
            <CallRecordingPlayer callId={callId} />
          ) : (
            <CallRecordingPlayer callId={callId} poster={poster} signOnPlay preload="none" />
          )}
          {interrupted}
        </>
      );
  }
}

/** Unknown or `failed` details read as the neutral copy. */
export function interruptedMessage(detail: CallRecordingState['end_detail']): string {
  if (detail === 'room_closed') return ENDED_CALL_RECORDING_COPY.roomClosed;
  if (detail === 'limit_reached') return ENDED_CALL_RECORDING_COPY.limitReached;
  return ENDED_CALL_RECORDING_COPY.interrupted;
}

export function PublishToggle({ callId, published }: { callId: string; published: boolean }) {
  const publish = usePublishCallRecording(callId);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Text as="p" variant="metadata" color="grey-04" className="min-w-0 flex-1">
        {published ? ENDED_CALL_RECORDING_COPY.published : ENDED_CALL_RECORDING_COPY.unpublished}
      </Text>
      <HubPillButton
        variant={published ? 'secondary' : 'primary'}
        analyticsLabel={published ? 'Call recording unpublish' : 'Call recording publish'}
        pending={publish.isPending}
        onClick={() => publish.mutate(!published)}
      >
        {published ? ENDED_CALL_RECORDING_COPY.unpublish : ENDED_CALL_RECORDING_COPY.publish}
      </HubPillButton>
      {publish.isError ? (
        <Text as="p" variant="footnote" color="red-01" className="basis-full">
          {lobbyErrorMessage(publish.error, ENDED_CALL_RECORDING_COPY.publishFailed)}
        </Text>
      ) : null}
    </div>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return (
    <Text as="p" variant="metadata" color="grey-04">
      {children}
    </Text>
  );
}
