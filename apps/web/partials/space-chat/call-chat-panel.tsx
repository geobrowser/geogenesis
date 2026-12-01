'use client';

import { SpaceChatPanel } from './space-chat-panel';

/**
 * A call's chat, live and ended (GEO-3885): the thread of the call's message in #general. `roomId`
 * is #general when the call names it, which starts the read early. Does not
 * check the `spaceChat` flag: whoever mounts it does.
 */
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
