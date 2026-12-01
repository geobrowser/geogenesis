'use client';

import { SpaceChatPanel } from './space-chat-panel';

/** A call's chat, live and ended (GEO-3885). Whoever mounts it checks the `spaceChat` flag. */
export function CallChatPanel({
  callId,
  spaceId,
  roomId,
  className,
  onArrival,
}: {
  callId: string;
  spaceId: string;
  roomId: string | null;
  className?: string;
  onArrival?: () => void;
}) {
  return (
    <SpaceChatPanel callId={callId} spaceId={spaceId} roomId={roomId} className={className} onArrival={onArrival} />
  );
}
