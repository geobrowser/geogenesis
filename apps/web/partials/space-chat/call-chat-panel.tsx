'use client';

import { SpaceChatPanel } from './space-chat-panel';

/** A call's chat, live and ended (GEO-3885). Whoever mounts it checks the `spaceChat` flag. */
export function CallChatPanel({
  callId,
  spaceId,
  roomId,
  className,
  onArrival,
  shown,
  untitled = false,
}: {
  callId: string;
  spaceId: string;
  roomId: string | null;
  className?: string;
  onArrival?: () => void;
  /** False while mounted on a tab that is not open. */
  shown?: boolean;
  /** Under a tab already named Chat: the header keeps only where the messages also go. */
  untitled?: boolean;
}) {
  return (
    <SpaceChatPanel
      callId={callId}
      spaceId={spaceId}
      roomId={roomId}
      className={className}
      onArrival={onArrival}
      shown={shown}
      title={untitled ? null : undefined}
    />
  );
}
