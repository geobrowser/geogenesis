'use client';

import * as React from 'react';

import type { LobbyPresenceState } from '~/core/debates/lobbies/hooks';
import type { useLobbyGuestSession } from '~/core/debates/lobbies/lobby-guest-hooks';
import { LobbyHeader } from '~/core/debates/lobbies/lobby-header';
import { type LobbyPhoneTab, LobbyRoomShell } from '~/core/debates/lobbies/lobby-room-shell';
import { LobbyPeople } from '~/core/debates/lobbies/lobby-roster';
import { type LobbyPageView, isMemberView } from '~/core/debates/lobbies/lobby-view';
import type { LobbyVoiceJoinChoice } from '~/core/debates/lobbies/lobby-voice';
import { useRoomCapabilities } from '~/core/debates/lobbies/room-capabilities';
import { useCurrentGeoChatUserId } from '~/core/debates/use-current-geo-chat-user-id';
import { useIsPhoneLayout } from '~/core/hooks/use-is-phone-layout';
import { useFeatureFlag } from '~/core/state/feature-flags';

import { PreJoinDeviceCheck } from '~/partials/community-calls/pre-join';
import { CallChatPanel } from '~/partials/space-chat/call-chat-panel';

import { CALL_ASIDE_COPY, CallAside, type CallAsideTab, liveCallAgenda } from './call-aside';
import { CallReactions } from './call-reactions';
import { CallScreenStage } from './call-screen-stage';
import { useChatUnreadMark } from './chat-unread';
import { callRecordingOf } from './recording/api';
import { CallRecordingBar, PreJoinRecordingNote, StageRecordingPrompt } from './recording/call-recording-room';
import { useStageRecordingNotice } from './recording/stage-notice';

/** A space call's room (GEO-3419): the lobby room with no claims, pairs or availability. */
export function CallRoom({
  lobby,
  state,
  onRetry,
  onLeave,
  voice,
  guestSession,
  exitHref,
}: {
  lobby: LobbyPageView;
  state: LobbyPresenceState;
  onRetry: () => void;
  onLeave: () => void;
  voice: { connectionId: string; setVoiceConnected: (connected: boolean) => void; awayAt: string | null };
  guestSession: ReturnType<typeof useLobbyGuestSession>;
  exitHref: string;
}) {
  const phone = useIsPhoneLayout();
  const currentUserId = useCurrentGeoChatUserId();
  const [tab, setTab] = React.useState<LobbyPhoneTab>('people');
  const capabilities = useRoomCapabilities();
  const chatEnabled = useFeatureFlag('spaceChat');
  // The agenda beside the chat is the scheduled-calls feature's (GEO-3885).
  const spaceCalls = useFeatureFlag('spaceCalls');
  const agendaEnabled = spaceCalls && lobby.call != null;
  // Reactions are the scheduled-calls feature's too.
  const reactions = spaceCalls;
  const [asideTab, setAsideTab] = React.useState<CallAsideTab>('chat');
  const chatSpaceId = lobby.call?.space_id ?? capabilities.space?.id ?? null;
  const chatOn = capabilities.spaceChat && chatEnabled && chatSpaceId !== null;
  // Everyone is told from the server's state, whatever this browser's flag says.
  const recording = callRecordingOf(lobby)?.status === 'recording';
  const viewer = isMemberView(lobby) ? lobby.viewer : null;
  const onStage =
    state.status === 'joined' &&
    viewer !== null &&
    (viewer.hosting || viewer.role === 'host' || viewer.role === 'speaker');
  const stageNotice = useStageRecordingNotice(lobby.lobby_id, recording, onStage);
  // A phone shows the chat only on its tab; a desktop keeps it beside the people. Either way the
  // agenda tab covers it.
  const chatShown = (!phone || tab === 'aside') && (!agendaEnabled || asideTab === 'chat');
  const chatUnread = useChatUnreadMark(chatShown);
  // The space's chat as the call's aside (GEO-3422), so the conversation outlives the call.
  const chatPanel = (spaceId: string) => (
    <CallChatPanel
      callId={lobby.lobby_id}
      spaceId={spaceId}
      roomId={lobby.call?.chat_room_id ?? null}
      onArrival={chatUnread.onArrival}
      shown={chatShown}
      untitled={agendaEnabled}
      className="max-md:h-[60dvh] min-h-0 flex-1"
    />
  );

  return (
    <LobbyRoomShell
      lobby={lobby}
      state={state}
      onRetry={onRetry}
      onLeave={onLeave}
      voice={voice}
      guestSession={guestSession}
      exitHref={exitHref}
      header={<LobbyHeader lobby={lobby} phone={phone} availability={null} />}
      belowHeader={<CallRecordingBar lobby={lobby} />}
      people={
        <>
          <StageRecordingPrompt notice={stageNotice.notice} onAcknowledge={stageNotice.acknowledge} onLeave={onLeave} />
          {reactions ? (
            <CallReactions>
              <CallScreenStage members={lobby.members}>
                <LobbyPeople lobby={lobby} viewerId={currentUserId} ownAvailable={undefined} disagreements={null} />
              </CallScreenStage>
            </CallReactions>
          ) : (
            <CallScreenStage members={lobby.members}>
              <LobbyPeople lobby={lobby} viewerId={currentUserId} ownAvailable={undefined} disagreements={null} />
            </CallScreenStage>
          )}
        </>
      }
      // The space's chat as the call's aside (GEO-3422), so the conversation outlives the call.
      aside={
        agendaEnabled
          ? {
              tab: chatOn ? CALL_ASIDE_COPY.chat : CALL_ASIDE_COPY.agenda,
              label: chatOn ? 'Call agenda and chat' : 'Call agenda',
              mark: chatUnread.mark,
              content: (
                <CallAside
                  tab={asideTab}
                  onTab={setAsideTab}
                  agenda={liveCallAgenda(lobby.call!)}
                  chatMark={chatUnread.mark}
                  chat={chatOn ? chatPanel(chatSpaceId!) : null}
                />
              ),
            }
          : chatOn
            ? { tab: 'Chat', label: 'Space chat', mark: chatUnread.mark, content: chatPanel(chatSpaceId!) }
            : undefined
      }
      tab={tab}
      onTab={setTab}
      voiceExtras={{
        preJoin: join => (
          <CallPreJoin
            recording={recording}
            onJoin={choice => {
              if (recording) stageNotice.acknowledge();
              join(choice);
            }}
          />
        ),
      }}
    />
  );
}

/** A host's or speaker's mic and camera check before their voice first connects. */
function CallPreJoin({ recording, onJoin }: { recording: boolean; onJoin: (choice: LobbyVoiceJoinChoice) => void }) {
  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3" data-testid="call-pre-join">
      {recording ? <PreJoinRecordingNote /> : null}
      <PreJoinDeviceCheck joinLabel="Join with these" joining={false} onJoin={onJoin} initialVideo={false} />
    </div>
  );
}
