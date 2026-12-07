'use client';

import { useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { useDebateGatewayScope } from '~/core/debates/debate-gateway';
import { useGeoChatAuth } from '~/core/debates/hooks';
import { debateLobbyQuery } from '~/core/debates/lobbies/hooks';
import { hostsLabel, untilLabel } from '~/core/debates/lobbies/lobby-format';
import { useCopyLink } from '~/core/debates/lobbies/lobby-header';
import type { LobbyPageView } from '~/core/debates/lobbies/lobby-view';
import { useRoomCapabilities } from '~/core/debates/lobbies/room-capabilities';
import { useMinuteNow } from '~/core/debates/lobbies/use-minute-now';
import { HubPillButton } from '~/core/debates/matchmaking/hub-pill-button';
import { useAccessControl } from '~/core/hooks/use-access-control';
import { spaceCallSeriesEditPath, spaceCallSeriesPath, spaceCallsTabPath } from '~/core/space-calls/routes';
import { agendaConflictBase, agendaErrorMessage } from '~/core/space-calls/series/call-errors';
import { callDateLabel, callTimeLabel, callTitle, roomOpensLabel } from '~/core/space-calls/series/format';
import { useSaveCallAgenda } from '~/core/space-calls/series/hooks';
import { lastSeriesCall, useSpacePastCalls } from '~/core/space-calls/series/past-calls';
import { spaceChatTabPath } from '~/core/space-chat/routes';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { NavUtils } from '~/core/utils/utils';

import { Text } from '~/design-system/text';

import { SpaceChatPanel } from '~/partials/space-chat/space-chat-panel';

import { CallAgenda } from './call-agenda';
import { CallRemind } from './call-remind';
import { CallManageMenu, DeleteCallDialog, type DeleteTarget, type ManagedCall } from './delete-call-dialog';
import { PastCallTile } from './past-call-tile';
import { PreCallView } from './pre-call-view';

export const SERIES_DEFAULT_AGENDA_NOTE = 'From the series description.';
export const CALLS_PAUSED_LABEL = 'Scheduled calls are paused.';

const LAST_TIME = 'Last time';
export const PRE_CALL_COPY = {
  calls: 'Calls',
  space: 'Space',
  hostedBy: 'hosted by',
  chatIn: 'chat in',
  general: '# general',
  opensSoon: 'The room opens soon',
} as const;
const COPY_LINK = { copy: 'Copy link', copied: 'Link copied' } as const;

/**
 * A space call's page before its room opens (GEO-3420), in place of the lobby's not-yet-open card.
 * The lobby page refetches at `opens_at` and swaps in the room.
 */
export function CallPreOpen({ lobby }: { lobby: LobbyPageView }) {
  const call = lobby.call;
  const spaceCalls = useFeatureFlag('spaceCalls');
  const chatFlag = useFeatureFlag('spaceChat');
  const { spaceChat } = useRoomCapabilities();
  const chatShown = chatFlag && spaceChat;
  const now = useMinuteNow();
  const saveAgenda = useSaveCallAgenda(lobby.lobby_id);
  const { isEditor } = useAccessControl(call?.space_id ?? '');
  const { authenticated, accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [deleting, setDeleting] = React.useState<DeleteTarget | null>(null);
  // Its space's schedule events move or cancel it; signed out, the guest view polls instead.
  useDebateGatewayScope({ scope: 'space', space_id: call?.space_id ?? '' }, authenticated && Boolean(call));
  const { copied, copy } = useCopyLink(lobby.lobby_id);
  const recurringSeriesId = call?.series && !call.series.one_off ? call.series.series_id : null;
  // The Calls tab's own read: its first page, newest first, holds a weekly series' last call.
  const past = useSpacePastCalls(call?.space_id ?? '', spaceCalls && recurringSeriesId !== null);
  if (!call) return null;
  const last = recurringSeriesId
    ? lastSeriesCall(past.data?.pages.flatMap(page => page.calls) ?? [], recurringSeriesId)
    : undefined;

  const series = call.series ?? null;
  const agenda = call.agenda ?? null;
  const fallback = agenda === null && series?.description ? series.description : null;
  const viewer = call.viewer ?? null;
  const managed: ManagedCall = {
    spaceId: call.space_id,
    callId: lobby.lobby_id,
    name: lobby.name,
    startsAt: lobby.starts_at,
    seriesId: series?.series_id ?? null,
    seriesName: series?.name ?? null,
    oneOff: series?.one_off ?? false,
  };

  const hosts = hostsLabel(lobby.hosts ?? []);
  const titled = callTitle(lobby.name, lobby.starts_at, series && { name: series.name, recurring: !series.one_off });

  return (
    <>
      <PreCallView
        name={titled.title}
        crumbs={[
          { label: call.space_name ?? PRE_CALL_COPY.space, href: NavUtils.toSpace(call.space_id) },
          { label: PRE_CALL_COPY.calls, href: spaceCalls ? spaceCallsTabPath(call.space_id) : null },
          ...(titled.series
            ? [
                {
                  label: titled.series,
                  href: spaceCalls && recurringSeriesId ? spaceCallSeriesPath(call.space_id, recurringSeriesId) : null,
                },
              ]
            : []),
          { label: callDateLabel(lobby.starts_at) ?? titled.title, href: null },
        ]}
        meta={
          <>
            {[titled.series, callTimeLabel(lobby.starts_at, null), hosts ? `${PRE_CALL_COPY.hostedBy} ${hosts}` : null]
              .filter(Boolean)
              .join(' · ')}
            {chatShown ? (
              <>
                {` · ${PRE_CALL_COPY.chatIn} `}
                <Link href={spaceChatTabPath(call.space_id)} className="hover:text-text hover:underline">
                  {PRE_CALL_COPY.general}
                </Link>
              </>
            ) : null}
          </>
        }
        startsAt={lobby.starts_at}
        endsAt={call.ends_at ?? null}
        opensLabel={
          call.held
            ? CALLS_PAUSED_LABEL
            : (roomOpensLabel(lobby.starts_at, lobby.opens_at, untilLabel(lobby.opens_at, now)) ??
              PRE_CALL_COPY.opensSoon)
        }
        opensSoon={!call.held}
        editHref={spaceCalls && isEditor && series ? spaceCallSeriesEditPath(call.space_id, series.series_id) : null}
        chat={
          chatShown ? (
            <SpaceChatPanel
              spaceId={call.space_id}
              roomId={call.chat_room_id ?? null}
              title={PRE_CALL_COPY.general}
              className="min-h-0 flex-1"
            />
          ) : null
        }
        remind={
          <CallRemind
            spaceId={call.space_id}
            callId={lobby.lobby_id}
            seriesId={series && !series.one_off ? series.series_id : null}
            call={viewer?.reminded ?? lobby.viewer.reminded}
            series={viewer?.series_reminded ?? false}
            analyticsLabel="Pre-call remind"
          />
        }
        agenda={
          <CallAgenda
            markdown={agenda?.body ?? fallback ?? ''}
            updatedAt={agenda?.updated_at ?? null}
            note={fallback ? SERIES_DEFAULT_AGENDA_NOTE : null}
            canEdit={viewer?.can_edit_agenda ?? false}
            onSave={(body, base) => saveAgenda.mutateAsync({ body, base_updated_at: base })}
            errorMessage={agendaErrorMessage}
            conflictBase={agendaConflictBase}
            copyFromLast={
              last
                ? async () =>
                    (
                      await queryClient.fetchQuery(
                        debateLobbyQuery({ queryClient, lobbyId: last.call_id, accountKey, getPrivyIdentityToken })
                      )
                    ).call?.agenda?.body ?? ''
                : undefined
            }
          />
        }
        manage={spaceCalls && isEditor ? <CallManageMenu call={managed} onPick={setDeleting} /> : null}
        copyLink={
          <HubPillButton analyticsLabel="Pre-call copy link" onClick={() => void copy()}>
            {copied ? COPY_LINK.copied : COPY_LINK.copy}
          </HubPillButton>
        }
        lastTime={
          last ? (
            <section aria-label={LAST_TIME} className="flex flex-col gap-3" data-testid="pre-call-last-time">
              <Text as="h2" variant="smallTitle">
                {LAST_TIME}
              </Text>
              <ul className="max-w-[420px]">
                <PastCallTile spaceId={call.space_id} call={last} />
              </ul>
            </section>
          ) : null
        }
      />
      {deleting ? (
        <DeleteCallDialog
          target={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => router.push(spaceCallsTabPath(call.space_id))}
        />
      ) : null}
    </>
  );
}
