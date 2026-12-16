'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { type DebateCallPast, dashlessId } from '~/core/debates/api';
import { hostsLabel, personName } from '~/core/debates/lobbies/lobby-format';
import { useCopyLink } from '~/core/debates/lobbies/lobby-header';
import { LobbyHostLists } from '~/core/debates/lobbies/lobby-moderation';
import { LobbyPersonName } from '~/core/debates/lobbies/lobby-people';
import { type LobbyPageView, isMemberView } from '~/core/debates/lobbies/lobby-view';
import { HubPillButton, hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { liveCallAgenda } from '~/core/space-calls/call-aside';
import { useFlaggedCallRecording } from '~/core/space-calls/recording/call-recording-room';
import {
  EndedRecordingBody,
  PublishToggle,
  canPublishEndedRecording,
  useEndedCallRecording,
} from '~/core/space-calls/recording/ended-call-recording';
import { pastCallDateLabel, pastCallLengthLabel } from '~/core/space-calls/recording/past-call-card';
import { spaceCallSeriesPath, spaceCallsTabPath } from '~/core/space-calls/routes';
import { callTimeLabel, callTitle } from '~/core/space-calls/series/format';
import { useSpacePastCalls } from '~/core/space-calls/series/past-calls';
import { useCallChatReplyTotal } from '~/core/space-chat/hooks';
import { renderMarkdownDocument } from '~/core/state/editor/markdown-render';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { NavUtils } from '~/core/utils/utils';

import { Avatar } from '~/design-system/avatar';
import { Text } from '~/design-system/text';

export const ENDED_CALL_COPY = {
  calls: 'Calls',
  allInSeries: 'All calls in this series',
  ended: 'Ended',
  copyLink: 'Copy link',
  copied: 'Link copied',
  description: 'Description',
  came: 'Came',
  messages: 'Messages in thread',
  whoCame: (count: number) => `Who came · ${count}`,
  more: (count: number) => `+${count} more`,
  fewer: 'Show fewer',
  guests: (count: number) => (count === 1 ? '1 guest without an account' : `${count} guests without an account`),
  agenda: 'Agenda',
  noAgenda: 'No agenda was written for this call.',
  chat: 'Chat',
  side: 'About this call',
  publishedTo: (space: string) => `Published to ${space}`,
  openEntity: 'Open entity',
  fromSeries: 'From the series description.',
} as const;

/** What the call's chat needs, passed to the page's one mount point for it. */
export type EndedCallChatContext = { callId: string; spaceId: string; roomId: string };

/**
 * A held call's page once it is over (GEO-3885), in place of the closed card: what it was, its
 * recording by the recording's own rules, its agenda and who came. No Chat tab without `chat` or a room.
 */
export function EndedCallPage({
  lobby,
  past,
  chat,
}: {
  lobby: LobbyPageView;
  past: DebateCallPast;
  chat?: (context: EndedCallChatContext) => React.ReactNode;
}) {
  const recording = useEndedCallRecording(lobby);
  const call = lobby.call;
  const roomId = call?.chat_room_id ?? null;
  // From the chat's reads once open, else one read of its root; no stat without a chat.
  const messageCount = useCallChatReplyTotal(chat ? roomId : null, lobby.lobby_id);
  // The past calls list carries a published recording's still, for the poster.
  const ready = recording?.recording.status === 'ready';
  const pastList = useSpacePastCalls(call?.space_id ?? '', Boolean(call) && ready);
  const still =
    pastList.data?.pages
      .flatMap(page => page.calls)
      .find(item => dashlessId(item.call_id) === dashlessId(lobby.lobby_id))?.recording?.thumbnail_url ?? null;
  if (!call) return null;
  const agenda = liveCallAgenda(call);

  return (
    <div
      className="mx-auto grid w-full max-w-[1200px] grid-cols-[minmax(0,1fr)_340px] gap-x-8 gap-y-6 px-4 py-8 lg:grid-cols-1"
      data-testid="ended-call-page"
    >
      <EndedCallHeader lobby={lobby} past={past} />
      <div className="flex min-w-0 flex-col gap-8">
        {recording ? (
          <section aria-label="Recording" className="flex flex-col gap-4" data-testid="ended-call-recording">
            {canPublishEndedRecording(recording) ? (
              <div className="rounded-xl border border-grey-02 p-4">
                <PublishToggle callId={lobby.lobby_id} published={recording.recording.published} />
              </div>
            ) : null}
            <EndedRecordingBody callId={lobby.lobby_id} recording={recording.recording} poster={still} />
          </section>
        ) : null}
        {call.entity_id ? (
          <EndedCallEntity spaceId={call.space_id} spaceName={call.space_name ?? null} entityId={call.entity_id} />
        ) : null}
        <EndedCallPeople past={past} messageCount={messageCount} />
        {/* Hosts can still look up who was banned and what was done. */}
        {isMemberView(lobby) && lobby.viewer.role === 'host' ? <LobbyHostLists lobby={lobby} /> : null}
      </div>
      <EndedCallSide
        agenda={agenda.markdown}
        fromSeries={agenda.fromSeries}
        chat={roomId ? chat?.({ callId: lobby.lobby_id, spaceId: call.space_id, roomId }) : null}
      />
    </div>
  );
}

function EndedCallHeader({ lobby, past }: { lobby: LobbyPageView; past: DebateCallPast }) {
  const call = lobby.call!;
  const { copied, copy } = useCopyLink(lobby.lobby_id);
  const spaceCalls = useFeatureFlag('spaceCalls');
  const hosts = lobby.hosts?.length ? lobby.hosts : past.attendees.filter(person => person.role === 'host');
  const hosted = hostsLabel(hosts);
  const recording = useFlaggedCallRecording(lobby);
  // As on the past-call card, for everyone: an unpublished recording's length is never read.
  const published = recording?.published && recording.status === 'ready' ? recording : null;
  const titled = callTitle(
    lobby.name,
    lobby.starts_at,
    call.series ? { name: call.series.name, recurring: !call.series.one_off } : null
  );
  const seriesHref =
    spaceCalls && call.series && !call.series.one_off
      ? spaceCallSeriesPath(call.space_id, call.series.series_id)
      : null;
  const meta = [
    ENDED_CALL_COPY.ended,
    pastCallDateLabel(past.started_at),
    callTimeLabel(past.started_at, past.ended_at),
    pastCallLengthLabel({ recording: published, duration_seconds: past.duration_seconds }),
    hosted ? `Hosted by ${hosted}` : null,
  ].filter(Boolean);

  return (
    <header className="col-span-full flex flex-wrap items-end justify-between gap-4 border-b border-grey-02 pb-6">
      <div className="flex min-w-0 flex-col gap-2 wrap-anywhere">
        <nav aria-label="Breadcrumb" className="flex flex-wrap gap-1.5 text-footnoteMedium text-grey-04">
          <Link href={NavUtils.toSpace(call.space_id)} className="hover:text-text">
            {call.space_name ?? 'Space'}
          </Link>
          <span aria-hidden>/</span>
          <Link href={spaceCallsTabPath(call.space_id)} className="hover:text-text">
            {ENDED_CALL_COPY.calls}
          </Link>
          {seriesHref && call.series ? (
            <>
              <span aria-hidden>/</span>
              <Link href={seriesHref} className="hover:text-text">
                {call.series.name}
              </Link>
            </>
          ) : null}
        </nav>
        <Text as="h1" variant="largeTitle">
          {titled.title}
        </Text>
        <Text as="p" variant="metadata" color="grey-04" data-testid="ended-call-meta">
          {[titled.series, ...meta].filter(Boolean).join(' · ')}
        </Text>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3">
        {seriesHref ? (
          <Link
            href={seriesHref}
            className={hubPillClassName('secondary')}
            data-geo-analytics-label="Ended call series"
          >
            {ENDED_CALL_COPY.allInSeries}
          </Link>
        ) : null}
        <HubPillButton analyticsLabel="Ended call copy link" onClick={() => void copy()}>
          {copied ? ENDED_CALL_COPY.copied : ENDED_CALL_COPY.copyLink}
        </HubPillButton>
      </div>
    </header>
  );
}

/** Where the call's entity went, behind `spaceCalls`. */
function EndedCallEntity({
  spaceId,
  spaceName,
  entityId,
}: {
  spaceId: string;
  spaceName: string | null;
  entityId: string;
}) {
  const enabled = useFeatureFlag('spaceCalls');
  if (!enabled) return null;
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-grey-02 px-4 py-3"
      data-testid="ended-call-entity"
    >
      <Text as="p" variant="metadata" color="grey-04">
        {ENDED_CALL_COPY.publishedTo(spaceName ?? 'the space')}
      </Text>
      <Link
        href={NavUtils.toEntity(spaceId, entityId)}
        className="inline-flex items-center gap-1 text-metadataMedium text-ctaPrimary hover:underline"
        data-testid="call-entity-link"
        data-geo-analytics-label="Call entity link"
      >
        {ENDED_CALL_COPY.openEntity} <span aria-hidden>↗</span>
      </Link>
    </div>
  );
}

const PEOPLE_SHOWN = 8;

/** Counts for everyone; names only where geo-chat lists them. */
function EndedCallPeople({ past, messageCount }: { past: DebateCallPast; messageCount: number | null }) {
  const [all, setAll] = React.useState(false);
  const came = past.attendee_count + past.guest_count;
  const shown = all ? past.attendees : past.attendees.slice(0, PEOPLE_SHOWN);
  const unlisted = past.attendee_count - past.attendees.length;

  return (
    <>
      <dl className="flex flex-wrap gap-8" data-testid="ended-call-stats">
        <div className="flex flex-col gap-1">
          <dt className="text-metadata text-grey-04">{ENDED_CALL_COPY.came}</dt>
          <dd className="text-mediumTitle text-text">{came}</dd>
        </div>
        {messageCount !== null ? (
          <div className="flex flex-col gap-1">
            <dt className="text-metadata text-grey-04">{ENDED_CALL_COPY.messages}</dt>
            <dd className="text-mediumTitle text-text">{messageCount}</dd>
          </div>
        ) : null}
      </dl>
      {past.attendees.length > 0 ? (
        <section aria-label="Who came" className="flex flex-col gap-3">
          <Text as="h2" variant="smallTitle">
            {ENDED_CALL_COPY.whoCame(came)}
          </Text>
          <ul className="flex flex-wrap gap-2">
            {shown.map(person => (
              <li
                key={person.user_id}
                className="flex max-w-full min-w-0 items-center gap-2 rounded-full border border-grey-02 py-1 pr-3 pl-1 text-metadata"
              >
                <span className="size-6 shrink-0 overflow-hidden rounded-full">
                  <Avatar avatarUrl={person.avatar_cid} value={person.profile_space_id} alt="" size={24} />
                </span>
                <span className="min-w-0">
                  <LobbyPersonName person={person} interactionSurface="ended_call" lazy>
                    {personName(person)}
                  </LobbyPersonName>
                </span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3 text-metadata text-grey-04">
            {past.attendees.length > PEOPLE_SHOWN ? (
              <HubPillButton analyticsLabel="Ended call attendees" aria-expanded={all} onClick={() => setAll(!all)}>
                {all ? ENDED_CALL_COPY.fewer : ENDED_CALL_COPY.more(past.attendees.length - PEOPLE_SHOWN)}
              </HubPillButton>
            ) : null}
            {unlisted > 0 ? <span>{ENDED_CALL_COPY.more(unlisted)}</span> : null}
            {past.guest_count > 0 ? <span>{ENDED_CALL_COPY.guests(past.guest_count)}</span> : null}
          </div>
        </section>
      ) : null}
    </>
  );
}

/** Agenda and, once the call's chat is mounted, Chat. With only the agenda, a heading and no tabs. */
function EndedCallSide({ agenda, fromSeries, chat }: { agenda: string; fromSeries: boolean; chat: React.ReactNode }) {
  const [tab, setTab] = React.useState<'agenda' | 'chat'>('agenda');
  const id = React.useId();
  const hasChat = chat !== null && chat !== undefined && chat !== false;
  const agendaBody = agenda.trim() ? (
    <div className="flex flex-col gap-2">
      <div className="text-metadata wrap-anywhere text-text">{renderMarkdownDocument(agenda)}</div>
      {fromSeries ? (
        <Text as="p" variant="footnote" color="grey-04">
          {ENDED_CALL_COPY.fromSeries}
        </Text>
      ) : null}
    </div>
  ) : (
    <Text as="p" variant="metadata" color="grey-04">
      {ENDED_CALL_COPY.noAgenda}
    </Text>
  );

  return (
    <aside
      aria-label={ENDED_CALL_COPY.side}
      className="flex min-w-0 flex-col gap-4 border-l border-grey-02 pl-6 lg:border-t lg:border-l-0 lg:pt-6 lg:pl-0"
    >
      {hasChat ? (
        <>
          <div role="tablist" aria-label={ENDED_CALL_COPY.side} className="flex gap-4">
            {(['agenda', 'chat'] as const).map(key => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`${id}-${key}`}
                aria-selected={tab === key}
                aria-controls={`${id}-panel`}
                onClick={() => setTab(key)}
                className={cx('text-smallTitle', tab === key ? 'text-text' : 'text-grey-03 hover:text-text')}
              >
                {ENDED_CALL_COPY[key]}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`${id}-panel`}
            aria-labelledby={`${id}-${tab}`}
            className={cx('flex min-h-0 flex-col', tab === 'chat' && 'h-[680px] lg:h-[60dvh]')}
          >
            {tab === 'agenda' ? agendaBody : chat}
          </div>
        </>
      ) : (
        <>
          <Text as="h2" variant="smallTitle">
            {ENDED_CALL_COPY.agenda}
          </Text>
          {agendaBody}
        </>
      )}
    </aside>
  );
}
