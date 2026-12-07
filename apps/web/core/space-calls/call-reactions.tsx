'use client';

import { useMaybeRoomContext } from '@livekit/components-react';

import * as React from 'react';

import { ReactionsButton, ReactionsOverlay, useReactions } from '~/partials/community-calls/reactions';

/**
 * Floating emoji reactions over a live call's people (GEO-3885), on LiveKit's lossy data channel as
 * the community calls room sends them. Only inside a connected voice room: elsewhere, nothing.
 */
export function CallReactions({ children }: { children: React.ReactNode }) {
  const room = useMaybeRoomContext();
  if (!room) return <>{children}</>;
  return <RoomReactions>{children}</RoomReactions>;
}

function RoomReactions({ children }: { children: React.ReactNode }) {
  const { floaters, sendReaction } = useReactions();
  const room = useMaybeRoomContext();
  // A token without data publishing still sees everyone else's.
  const canSend = room?.localParticipant.permissions?.canPublishData !== false;
  return (
    <div className="relative flex min-w-0 flex-col gap-5 md:gap-3.5" data-testid="call-reactions">
      {children}
      <ReactionsOverlay floaters={floaters} />
      {canSend ? (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <ReactionsButton onSend={sendReaction} />
        </div>
      ) : null}
    </div>
  );
}
