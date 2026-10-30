'use client';

import * as React from 'react';

import { Text } from '~/design-system/text';

import type { DebateLobbyPair } from '../../api';
import { HubPillButton } from '../../matchmaking/hub-pill-button';
import { LobbyChatPanel } from '../lobby-chat/lobby-chat-panel';
import { LobbyDebateSubject } from '../lobby-debate-subject';
import { lobbyErrorMessage, pairLabel, pairRoundLabel, pairSubject } from '../lobby-format';
import type { LobbyPageView } from '../lobby-view';
import { type LobbyWatchSeat, findWatchedPair, useLobbyWatch } from './lobby-watch-context';
import { LOBBY_WATCH_COPY, LOBBY_WATCH_END_COPY, watchingLabel } from './lobby-watch-copy';
import { LobbyWatchMedia } from './lobby-watch-media';
import { useLobbyLiveDebate } from './use-lobby-live-debate';
import { useLobbyWatchSession } from './use-lobby-watch-session';
import { WatchTurnClock } from './watch-turn-clock';

/**
 * The debate this tab watches, above the lobby's people (GEO-3138). The lobby stays mounted around
 * it, so presence, roster and lobby chat carry on; leaving goes back to them.
 */
export function LobbyWatchStage({ lobby }: { lobby: LobbyPageView }) {
  const { watchingDebateId, seat } = useLobbyWatch();
  const pair = findWatchedPair(lobby.debate_pairs, watchingDebateId);
  if (!pair || !watchingDebateId || !seat) return null;
  return <WatchingPair key={watchingDebateId} lobby={lobby} pair={pair} debateId={watchingDebateId} seat={seat} />;
}

function WatchingPair({
  lobby,
  pair,
  debateId,
  seat,
}: {
  lobby: LobbyPageView;
  pair: DebateLobbyPair;
  debateId: string;
  seat: LobbyWatchSeat;
}) {
  const { stop } = useLobbyWatch();
  const session = useLobbyWatchSession({ lobbyId: lobby.lobby_id, debateId, seat, onGone: stop });
  const { state } = session;
  const subject = pairSubject(pair, lobby.members);
  const round = pairRoundLabel(pair.progress);
  // The lobby view's count follows `debate.lobby_watchers_changed` (or a guest's poll); the lease's
  // stands in until the view has one.
  const watcherCount = pair.watch?.watcher_count ?? session.watcherCount;
  const headingId = React.useId();
  const { data: debate } = useLobbyLiveDebate({
    lobbyId: lobby.lobby_id,
    debateId,
    watching: state.status === 'watching',
    guest: seat.kind === 'guest',
  });

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-xl border border-grey-02 bg-white p-3"
      data-testid="lobby-watch-stage"
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-footnoteMedium text-[#D9341C]">
            <span aria-hidden className="size-1.5 rounded-full bg-red-01" />
            {LOBBY_WATCH_COPY.live}
            {watcherCount ? <span className="text-grey-04"> · {watchingLabel(watcherCount)}</span> : null}
          </p>
          <h2 id={headingId} className="truncate text-metadataMedium text-text">
            {pairLabel(pair)}
          </h2>
          {subject?.phase === 'on_claim' || round ? (
            <Text as="p" variant="footnote" color="grey-04" ellipsize>
              {subject ? <LobbyDebateSubject subject={subject} bare /> : null}
              {subject?.phase === 'on_claim' && round ? ' · ' : null}
              {round}
            </Text>
          ) : null}
          {debate ? <WatchTurnClock debate={debate} /> : null}
        </div>
        <HubPillButton analyticsLabel="Lobby watch back" onClick={() => stop()} className="shrink-0">
          {LOBBY_WATCH_COPY.back}
        </HubPillButton>
      </div>

      {state.status === 'failed' ? (
        <WatchNotice
          message={lobbyErrorMessage(state.error, LOBBY_WATCH_COPY.failed)}
          action={LOBBY_WATCH_COPY.retry}
          onAction={session.retry}
        />
      ) : state.status === 'elsewhere' ? (
        <WatchNotice
          message={LOBBY_WATCH_COPY.elsewhere}
          action={LOBBY_WATCH_COPY.watchHere}
          onAction={session.retry}
        />
      ) : (
        <LobbyWatchMedia
          // A fresh token is a fresh connection.
          key={state.status === 'watching' ? state.lease.token : 'starting'}
          people={pair.people}
          token={state.status === 'watching' ? state.lease : null}
          onDisconnected={session.onRoomDisconnected}
        />
      )}

      <Text as="p" variant="footnote" color="grey-04">
        {LOBBY_WATCH_COPY.voicePaused}
      </Text>

      <LobbyChatPanel
        lobby={lobby}
        target={{ kind: 'debate', debateId }}
        // Posting needs the watch lease; the page read before it says so.
        refreshOn={state.status === 'watching' ? state.lease.watch_id : null}
        className="h-72 rounded-lg border border-grey-02"
      />
    </section>
  );
}

function WatchNotice({ message, action, onAction }: { message: string; action: string; onAction: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg bg-grey-01 p-3">
      <Text as="p" variant="metadata" className="min-w-0 flex-1">
        {message}
      </Text>
      <HubPillButton analyticsLabel="Lobby watch retry" onClick={onAction}>
        {action}
      </HubPillButton>
    </div>
  );
}

/** Said once watching stops by itself; the lobby is already back underneath. */
export function LobbyWatchEndedNotice() {
  const { ended, dismissEnded } = useLobbyWatch();
  if (!ended) return null;
  return (
    <div className="flex items-center gap-2 rounded-xl border border-grey-02 bg-white p-3" role="status">
      <Text as="p" variant="metadata" className="min-w-0 flex-1">
        {LOBBY_WATCH_END_COPY[ended]}
      </Text>
      <HubPillButton analyticsLabel="Lobby watch ended dismiss" onClick={dismissEnded}>
        {LOBBY_WATCH_COPY.dismiss}
      </HubPillButton>
    </div>
  );
}
