'use client';

import * as React from 'react';

import cx from 'classnames';

import { useActionContext } from '~/core/action-context-provider';
import { copyShareLink } from '~/core/sharing/share-handoff';
import { createShareLink } from '~/core/sharing/share-link';
import { CallBreadcrumb, callCrumbs } from '~/core/space-calls/call-breadcrumb';
import { CallEntityLink } from '~/core/space-calls/call-entity-link';
import { CALL_HEADER_COPY, CallRecordingClock, callHeaderWhen, onStageCount } from '~/core/space-calls/call-header';
import { callRecordingOf } from '~/core/space-calls/recording/api';
import {
  EndCallPublishChoice,
  callRecordingMetaLabel,
  canManageCallRecording,
  useEndCallPublishes,
} from '~/core/space-calls/recording/call-recording-room';
import { spaceCallPath } from '~/core/space-calls/routes';
import { useFeatureFlag } from '~/core/state/feature-flags';

import { Ellipsis } from '~/design-system/icons/ellipsis';
import { LiveIndicator } from '~/design-system/live-indicator';
import { Text } from '~/design-system/text';

import { GeoPublisherNotice } from '~/partials/space-calls/geo-publisher-notice';

import { debateActionAnalyticsAttributes, debateSurfaceAnalyticsAttributes } from '../matchmaking/hub-analytics';
import { HubPillButton } from '../matchmaking/hub-pill-button';
import { EditLobbyButton, EditLobbyDialog, canEditLobby } from './edit-lobby-dialog';
import { useEndDebateLobby } from './hooks';
import { lobbyShareUrl } from './lobby-analytics';
import { LobbyBeforeOpenNote, useLobbyBeforeOpen } from './lobby-before-open';
import {
  debatingCount,
  debatingLabel,
  hereLabel,
  hostsLabel,
  isHosting,
  lobbyErrorMessage,
  lobbyHeadcount,
  raisedHands,
} from './lobby-format';
import { LobbyHostLists } from './lobby-moderation';
import { LobbyPopup } from './lobby-popup';
import { type LobbyPageView, type MemberLobbyPageView, isMemberView } from './lobby-view';
import { useRoomCapabilities } from './room-capabilities';

export const LOBBY_HEADER_COPY = {
  breadcrumb: 'Debates / Lobbies',
  copyLink: 'Copy link',
  copied: 'Link copied',
  endLobby: 'End lobby',
  endForEveryone: 'End for everyone',
  raisedHands: (count: number) => `Raised hands · ${count}`,
  callBreadcrumb: (space: string | null) => `${space ?? 'Space'} / Calls`,
  endCall: 'End call',
  /** Ending before it opens cancels it (GEO-4010), so a host in early gets the waiting card's words. */
  cancelLobby: 'Cancel lobby',
  cancelForEveryone: 'Cancel for everyone',
  keepIt: 'Keep it',
} as const;

/**
 * The lobby as the edit dialog reads it. A host in before it opens sees the room as open, but its
 * start can still move (GEO-4010), so the dialog gets the waiting view back.
 */
function useEditableLobby(lobby: LobbyPageView): LobbyPageView {
  const beforeOpen = useLobbyBeforeOpen();
  return React.useMemo(
    () => (beforeOpen ? { ...lobby, access: { status: 'not_yet_open' as const, opens_at: beforeOpen } } : lobby),
    [beforeOpen, lobby]
  );
}

/** "Hosted by Adam and Priya · Video on · Not recorded". */
export function lobbyMetaLabel(lobby: Pick<LobbyPageView, 'members'>) {
  const hosts = hostsLabel(lobby.members.filter(isHosting));
  return [hosts ? `Hosted by ${hosts}` : 'No host here', 'Video on', 'Not recorded'].join(' · ');
}

/** "Hosted by Adam and Priya · Recording", for a space call; no recording part when geo-chat sends none. */
export function callMetaLabel(lobby: Pick<LobbyPageView, 'members'>, recording: string | null = null) {
  const hosts = hostsLabel(lobby.members.filter(isHosting));
  return [hosts ? `Hosted by ${hosts}` : 'No host here', recording].filter(Boolean).join(' · ');
}

export function useCopyLink(lobbyId: string) {
  const getContext = useActionContext('share_dialog', 'lobby', lobbyId);
  const { space } = useRoomCapabilities();
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    const url = space ? `${window.location.origin}${spaceCallPath(space.id, lobbyId)}` : lobbyShareUrl(lobbyId);
    try {
      await copyShareLink(createShareLink(url, 'lobby', lobbyId, 'copy_link'), getContext());
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return { copied, copy };
}

/**
 * The lobby's header. Desktop: breadcrumb, title, Live, who hosts, then Copy link, the availability
 * pill, a host's Raised hands and End lobby. Phone: a smaller title with a "…" menu and Live.
 */
export function LobbyHeader({
  lobby,
  phone,
  availability,
}: {
  lobby: LobbyPageView;
  phone: boolean;
  /** The availability pill; on a phone it sits in the bottom bar instead. */
  availability: React.ReactNode;
}) {
  const beforeOpen = useLobbyBeforeOpen();
  const editable = useEditableLobby(lobby);
  const memberLobby = isMemberView(lobby) && lobby.viewer.hosting ? lobby : null;
  const hostLists = memberLobby ? <LobbyHostListsChip lobby={memberLobby} /> : null;
  const { noun, recording } = useRoomCapabilities();
  const recordingLabel = callRecordingMetaLabel(lobby);
  // Behind `spaceCalls`, a call's header links its place, dates it and times its recording.
  const callDesign = useFeatureFlag('spaceCalls') && noun === 'call';
  const recordingClock = callDesign && callRecordingOf(lobby)?.status === 'recording';
  const metaLabel = recording
    ? callDesign
      ? [callMetaLabel(lobby, recordingClock ? null : recordingLabel), callHeaderWhen(lobby.starts_at)]
          .filter(Boolean)
          .join(' · ')
      : callMetaLabel(lobby, recordingLabel)
    : lobbyMetaLabel(lobby);
  // Rendered only behind `spaceCalls` with an entity recorded; otherwise the header is unchanged.
  const entityLink =
    useFeatureFlag('spaceCalls') && lobby.call?.entity_id ? (
      <CallEntityLink spaceId={lobby.call.space_id} entityId={lobby.call.entity_id} />
    ) : null;

  if (phone) {
    return (
      <header className="flex flex-col gap-1.5 px-4 pt-3">
        <div className="flex items-center gap-2">
          <h1 className="min-w-0 flex-1 text-[22px] leading-[26px] font-semibold tracking-[-0.25px]">{lobby.name}</h1>
          <LobbyTitleMenu lobby={lobby} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Before it opens the only-hosts line says where the room stands; it isn't live yet. */}
          {beforeOpen ? null : <LivePill lobby={lobby} small />}
          {hostLists}
          {entityLink && lobby.call ? (
            <CallEntityLink
              spaceId={lobby.call.space_id}
              entityId={lobby.call.entity_id}
              className="text-metadata text-ctaPrimary hover:underline"
            />
          ) : null}
        </div>
        {beforeOpen ? <LobbyBeforeOpenNote opensAt={beforeOpen} /> : null}
      </header>
    );
  }

  return (
    <header className="flex flex-wrap items-center gap-4 border-b border-grey-02 px-8 py-4">
      <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
        {callDesign ? (
          lobby.call ? (
            <CallBreadcrumb crumbs={callCrumbs(lobby.call, lobby.starts_at)} />
          ) : null
        ) : (
          <Text as="p" variant="footnoteMedium" color="grey-04">
            {noun === 'call'
              ? LOBBY_HEADER_COPY.callBreadcrumb(lobby.call?.space_name ?? null)
              : LOBBY_HEADER_COPY.breadcrumb}
          </Text>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Text as="h1" variant="largeTitle">
            {lobby.name}
          </Text>
          {beforeOpen ? null : <LivePill lobby={lobby} />}
        </div>
        {entityLink || recordingClock ? (
          <Text as="p" variant="metadata" color="grey-04" className="flex flex-wrap items-center gap-2">
            <span>{metaLabel}</span>
            {recordingClock ? <CallRecordingClock lobby={lobby} /> : null}
            {entityLink}
          </Text>
        ) : (
          <Text as="p" variant="metadata" color="grey-04">
            {metaLabel}
          </Text>
        )}
        {beforeOpen ? <LobbyBeforeOpenNote opensAt={beforeOpen} /> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {hostLists}
        <EditLobbyButton lobby={editable} />
        <CopyLinkButton lobbyId={lobby.lobby_id} />
        {availability}
        {lobby.viewer.hosting ? <EndLobbyControl lobby={lobby} /> : null}
      </div>
    </header>
  );
}

function LivePill({ lobby, small = false }: { lobby: LobbyPageView; small?: boolean }) {
  const { debates, noun } = useRoomCapabilities();
  const stage = useFeatureFlag('spaceCalls') && noun === 'call';
  return (
    <LiveIndicator
      dot={small ? 'sm' : 'md'}
      className={small ? 'px-2 py-1 text-[14px] leading-[18px]' : 'px-2.5 py-1.5 text-metadata'}
    >
      Live · {hereLabel(lobbyHeadcount(lobby))}
      {debates ? ` · ${debatingLabel(debatingCount(lobby.members))}` : null}
      {stage ? ` · ${CALL_HEADER_COPY.onStage(onStageCount(lobby.members))}` : null}
    </LiveIndicator>
  );
}

function CopyLinkButton({ lobbyId }: { lobbyId: string }) {
  const { copied, copy } = useCopyLink(lobbyId);
  return (
    <HubPillButton analyticsLabel="Lobby copy link" onClick={() => void copy()}>
      <span className="inline-flex items-center gap-1.5">
        <LinkIcon />
        {copied ? LOBBY_HEADER_COPY.copied : LOBBY_HEADER_COPY.copyLink}
      </span>
    </HubPillButton>
  );
}

function EndLobbyControl({ lobby }: { lobby: LobbyPageView }) {
  const end = useEndDebateLobby(lobby.lobby_id);
  // Before it opens, ending cancels it and emails everyone going: said as the waiting card says it.
  const cancels = useLobbyBeforeOpen() !== null;
  // The mode the confirm was opened in: one opened as a cancel closes as the lobby opens (once its
  // request, if any, is done), rather than its button turning into "End for everyone".
  const mode = cancels ? 'cancel' : 'end';
  const [confirmingAs, setConfirmingAs] = React.useState<'cancel' | 'end' | null>(null);
  // Kept open while its request is in flight, so a press just before the opening isn't hidden.
  const confirming = confirmingAs !== null && (confirmingAs === mode || end.isPending);
  const setConfirming = (on: boolean) => setConfirmingAs(on ? mode : null);
  // The confirm's own mode, which its labels follow.
  const confirmCancels = confirmingAs === 'cancel';
  // The mode the request was sent as, which its error follows.
  const [sentAs, setSentAs] = React.useState<'cancel' | 'end' | null>(null);
  const errorCancels = (sentAs ?? mode) === 'cancel';
  const room = useRoomCapabilities().noun;
  // A call editor's choice to publish its recording (GEO-3421); sent only while it can be made.
  const [publishRecording, setPublishRecording] = React.useState(false);
  const publishes = useEndCallPublishes(lobby) && publishRecording;

  return (
    <>
      {confirming ? (
        <>
          <EndCallPublishChoice lobby={lobby} checked={publishRecording} onChange={setPublishRecording} />
          {lobby.call ? (
            <GeoPublisherNotice
              spaceId={lobby.call.space_id}
              viewerIsEditor={canManageCallRecording(lobby)}
              className="basis-full"
            />
          ) : null}
          <HubPillButton
            variant="primary"
            analyticsLabel={confirmCancels ? 'Lobby room cancel confirm' : 'Lobby end confirm'}
            pending={end.isPending}
            pendingLabel={confirmCancels ? 'Canceling…' : 'Ending…'}
            onClick={() => {
              setSentAs(confirmingAs);
              end.mutate({ publishRecording: publishes });
            }}
          >
            {confirmCancels ? LOBBY_HEADER_COPY.cancelForEveryone : LOBBY_HEADER_COPY.endForEveryone}
          </HubPillButton>
          <HubPillButton
            analyticsLabel={confirmCancels ? 'Lobby room cancel back' : 'Lobby end cancel'}
            onClick={() => setConfirming(false)}
          >
            {confirmCancels ? LOBBY_HEADER_COPY.keepIt : 'Cancel'}
          </HubPillButton>
        </>
      ) : (
        <HubPillButton
          analyticsLabel={cancels ? 'Lobby room cancel' : 'Lobby end'}
          onClick={() => setConfirming(true)}
          className="border-red-03 text-[#D9341C]"
        >
          {cancels
            ? LOBBY_HEADER_COPY.cancelLobby
            : room === 'call'
              ? LOBBY_HEADER_COPY.endCall
              : LOBBY_HEADER_COPY.endLobby}
        </HubPillButton>
      )}
      {end.isError ? (
        <Text as="p" variant="footnote" color="red-01" className="basis-full">
          {lobbyErrorMessage(
            end.error,
            errorCancels ? 'Could not cancel the lobby. Try again.' : `Could not end the ${room}. Try again.`
          )}
        </Text>
      ) : null}
    </>
  );
}

/** Phone: Copy link and, for a host, Edit lobby and End lobby behind the title's "…". */
function LobbyTitleMenu({ lobby }: { lobby: LobbyPageView }) {
  const editable = useEditableLobby(lobby);
  const [open, setOpen] = React.useState(false);
  // Out here, not in the sheet: a dialog opened inside the modal sheet can't be tapped.
  const [editing, setEditing] = React.useState(false);
  const title = useRoomCapabilities().noun === 'call' ? 'Call options' : 'Lobby options';

  return (
    <>
      <LobbyPopup
        open={open}
        onOpenChange={setOpen}
        title={title}
        trigger={
          <button
            type="button"
            aria-label={title}
            {...debateActionAnalyticsAttributes('hub', 'Lobby options')}
            className="flex size-8 shrink-0 items-center justify-center rounded-full text-grey-04 hover:bg-grey-01 hover:text-text"
          >
            <Ellipsis />
          </button>
        }
      >
        <div className="flex flex-col gap-2 pb-1">
          <CopyLinkRow lobbyId={lobby.lobby_id} />
          {lobby.viewer.hosting || canEditLobby(lobby) ? (
            <div className="flex flex-wrap gap-2">
              <EditLobbyButton lobby={editable} onOpen={() => setEditing(true)} />
              {lobby.viewer.hosting ? <EndLobbyControl lobby={lobby} /> : null}
            </div>
          ) : null}
        </div>
      </LobbyPopup>
      {editing ? <EditLobbyDialog lobby={editable} onClose={() => setEditing(false)} /> : null}
    </>
  );
}

function CopyLinkRow({ lobbyId }: { lobbyId: string }) {
  const { copied, copy } = useCopyLink(lobbyId);
  return (
    <button
      type="button"
      data-geo-analytics-label="Lobby copy link"
      data-geo-analytics-intent={debateSurfaceAnalyticsAttributes('hub', 'action')['data-geo-analytics-intent']}
      onClick={() => void copy()}
      className="flex h-11 w-full items-center gap-2.5 text-left text-[17px] text-text"
    >
      <LinkIcon />
      {copied ? LOBBY_HEADER_COPY.copied : LOBBY_HEADER_COPY.copyLink}
    </button>
  );
}

/** A host's way into raised hands, the banned list and the log. */
function LobbyHostListsChip({ lobby }: { lobby: MemberLobbyPageView }) {
  const [open, setOpen] = React.useState(false);
  const hands = raisedHands(lobby.members).length;

  return (
    <LobbyPopup
      open={open}
      onOpenChange={setOpen}
      title="Host lists"
      wide
      trigger={
        <button
          type="button"
          {...debateActionAnalyticsAttributes('hub', 'Lobby host lists', 'open_lobby_host_controls')}
          className={cx(
            'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-3 text-metadata whitespace-nowrap transition-colors',
            hands > 0 ? 'border-ctaPrimary bg-ctaTertiary text-ctaPrimary' : 'border-grey-02 text-text hover:bg-grey-01'
          )}
        >
          {LOBBY_HEADER_COPY.raisedHands(hands)}
        </button>
      }
    >
      <div className="p-1.5">
        <LobbyHostLists lobby={lobby} />
      </div>
    </LobbyPopup>
  );
}

function LinkIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </svg>
  );
}
