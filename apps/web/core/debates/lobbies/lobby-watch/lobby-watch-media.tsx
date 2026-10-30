'use client';

import {
  LiveKitRoom,
  RoomAudioRenderer,
  type TrackReference,
  useAudioPlayback,
  useConnectionState,
  useParticipants,
  useRoomContext,
  useTracks,
} from '@livekit/components-react';

import * as React from 'react';

import cx from 'classnames';
import { ConnectionState, type DisconnectReason, RoomEvent, type RoomOptions, Track } from 'livekit-client';

import { ExtendedReconnectPolicy } from '~/core/livekit/extended-reconnect-policy';

import { Avatar } from '~/design-system/avatar';

import { type DebateLobbyPairPerson, dashlessId } from '../../api';
import { TrackVideo } from '../../track-video';
import { personName } from '../lobby-format';

export const LOBBY_WATCH_MEDIA_COPY = {
  connecting: 'Connecting…',
  reconnecting: 'Reconnecting…',
  cameraOff: 'Camera off',
  tapToHear: 'Tap to hear the debate',
  hear: 'Turn on sound',
  speaking: 'Speaking',
} as const;

/** A subscribe-only debate room: nothing is published, so no capture options. */
const WATCH_ROOM_OPTIONS: RoomOptions = {
  reconnectPolicy: new ExtendedReconnectPolicy(),
  adaptiveStream: true,
  dynacast: true,
};

const CAMERA_SOURCES = [Track.Source.Camera];
const CAMERA_UPDATES = { updateOnlyOn: [RoomEvent.TrackMuted, RoomEvent.TrackUnmuted] };

/**
 * Both debaters' video and audio, from a watch-only token (GEO-3138). Without a token yet, the
 * same tiles with avatars, so the layout does not jump when the room connects.
 */
export function LobbyWatchMedia({
  people,
  token,
  onDisconnected,
}: {
  people: DebateLobbyPairPerson[];
  token: { token: string; url: string } | null;
  /** The room went away after connecting: the debate ended, access was withdrawn, or another tab took it. */
  onDisconnected: (reason?: DisconnectReason) => void;
}) {
  if (!token) return <WatchTiles people={people} cameras={NO_CAMERAS} speaking={NO_SPEAKING} notice="connecting" />;
  return (
    <LiveKitRoom
      token={token.token}
      serverUrl={token.url}
      connect
      audio={false}
      video={false}
      options={WATCH_ROOM_OPTIONS}
      className="flex flex-col gap-2"
    >
      <ConnectedWatch people={people} onDisconnected={onDisconnected} />
      <RoomAudioRenderer />
    </LiveKitRoom>
  );
}

const NO_CAMERAS: ReadonlyMap<string, TrackReference> = new Map();
const NO_SPEAKING: ReadonlySet<string> = new Set();

function ConnectedWatch({
  people,
  onDisconnected,
}: {
  people: DebateLobbyPairPerson[];
  onDisconnected: (reason?: DisconnectReason) => void;
}) {
  const room = useRoomContext();
  const state = useConnectionState();
  const { canPlayAudio, startAudio } = useAudioPlayback(room);
  const participants = useParticipants();
  const cameraTracks = useTracks(CAMERA_SOURCES, CAMERA_UPDATES);

  // Disconnected before the first connect is a failed join, which the room retries; after it, the
  // room is gone.
  const [everConnected, setEverConnected] = React.useState(false);
  React.useEffect(() => {
    if (state === ConnectionState.Connected) setEverConnected(true);
  }, [state]);
  React.useEffect(() => {
    if (!everConnected) return;
    room.on(RoomEvent.Disconnected, onDisconnected);
    return () => {
      room.off(RoomEvent.Disconnected, onDisconnected);
    };
  }, [everConnected, onDisconnected, room]);

  const cameras = React.useMemo(() => {
    const map = new Map<string, TrackReference>();
    for (const reference of cameraTracks) {
      if (!reference.publication.track || reference.publication.isMuted) continue;
      map.set(identityKey(reference.participant.identity), reference);
    }
    return map;
  }, [cameraTracks]);
  const speaking = React.useMemo(() => {
    const set = new Set<string>();
    for (const participant of participants) {
      if (participant.isSpeaking) set.add(identityKey(participant.identity));
    }
    return set;
  }, [participants]);

  const notice =
    state === ConnectionState.Reconnecting || state === ConnectionState.SignalReconnecting
      ? 'reconnecting'
      : state !== ConnectionState.Connected
        ? 'connecting'
        : null;

  return (
    <>
      <WatchTiles people={people} cameras={cameras} speaking={speaking} notice={notice} />
      {state === ConnectionState.Connected && !canPlayAudio ? (
        // iOS blocks playback until a tap.
        <button
          type="button"
          onClick={() => void startAudio()}
          className="self-center rounded-full bg-text px-4 py-1.5 text-metadataMedium text-white"
        >
          {LOBBY_WATCH_MEDIA_COPY.hear}
        </button>
      ) : null}
    </>
  );
}

function WatchTiles({
  people,
  cameras,
  speaking,
  notice,
}: {
  people: DebateLobbyPairPerson[];
  cameras: ReadonlyMap<string, TrackReference>;
  speaking: ReadonlySet<string>;
  notice: 'connecting' | 'reconnecting' | null;
}) {
  return (
    <div className="grid grid-cols-2 gap-2" data-testid="lobby-watch-tiles">
      {people.map(person => {
        const key = identityKey(person.user_id);
        const camera = cameras.get(key);
        const talking = speaking.has(key);
        return (
          <figure
            key={person.user_id}
            className={cx(
              'relative aspect-[3/4] overflow-hidden rounded-xl bg-grey-01 ring-2 transition-shadow',
              talking ? 'ring-green' : 'ring-transparent'
            )}
          >
            {camera ? (
              <TrackVideo track={camera.publication.track} />
            ) : (
              <div className="flex size-full flex-col items-center justify-center gap-2">
                <span className="size-16 overflow-hidden rounded-full">
                  <Avatar avatarUrl={person.avatar_cid} value={person.profile_space_id} size={64} />
                </span>
                <span className="text-footnote text-grey-04">
                  {notice === 'connecting'
                    ? LOBBY_WATCH_MEDIA_COPY.connecting
                    : notice === 'reconnecting'
                      ? LOBBY_WATCH_MEDIA_COPY.reconnecting
                      : LOBBY_WATCH_MEDIA_COPY.cameraOff}
                </span>
              </div>
            )}
            <figcaption className="absolute bottom-2 left-2 max-w-[calc(100%-1rem)] truncate rounded-full bg-white/85 px-2 py-0.5 text-footnoteMedium text-text">
              {personName(person)}
              {talking ? <span className="sr-only"> · {LOBBY_WATCH_MEDIA_COPY.speaking}</span> : null}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}

function identityKey(id: string) {
  return dashlessId(id).toLowerCase();
}
