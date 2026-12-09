'use client';

import * as React from 'react';

import cx from 'classnames';

import { capture } from '~/core/analytics';
import { rankDayParams } from '~/core/blocks/ranking/best-debates-ranking-filters';
import {
  BEST_DEBATES_GRADE_PARAM,
  BEST_DEBATES_GRADE_TIERS,
  BEST_DEBATES_TEAM_VIEW_PARAM,
  BEST_DEBATES_TEAM_VIEW_TO_RANK,
  BEST_DEBATES_VIEWS,
  BEST_DEBATES_WINDOW_DAYS,
  type BestDebatesPeriod,
  type BestDebatesView,
  type PeriodDebate,
  buildBestDebatesViewRows,
  buildDayCoverage,
  dayLabel,
  personalCoverageSentence,
  rankerCountLabel,
  recentDayKeys,
  teamCoverageSentence,
} from '~/core/blocks/ranking/best-debates-views';
import { RankingComposeBallotContext } from '~/core/blocks/ranking/ranking-compose-ballot-context';
import type { RankingComposeMode } from '~/core/blocks/ranking/ranking-compose-url';
import { useBestDebateDisplays } from '~/core/blocks/ranking/use-best-debate-displays';
import {
  type BestDebatesRankers,
  useBestDebatesRankers,
  useBestDebatesWindow,
  useNyTodayKey,
} from '~/core/blocks/ranking/use-best-debates';
import { useMyPushedDownDebates } from '~/core/blocks/ranking/use-my-pushed-down-debates';
import { type RankingEntryDisplay, useRankingEntryEntities } from '~/core/blocks/ranking/use-ranking-entry-entities';
import { SegmentedControl } from '~/core/debates/matchmaking/debate-calendar-controls';
import { useIsMobileLayout } from '~/core/hooks/use-is-mobile-layout';
import { normId } from '~/core/utils/norm-id';
import { NavUtils } from '~/core/utils/utils';

import { Button, DARK_BUTTON_FOCUS_CLASS_NAME } from '~/design-system/button';

import { BestDebateDisplaysContext, BestDebateRow, RankerAvatars } from './best-debates/best-debate-row';
import { BestDebateWatchProvider } from './best-debates/best-debate-watch';
import { DownRankButton, RankButton } from './best-debates/best-debates-team-row';
import { useBestDebatesBlockRanking } from './best-debates/use-best-debates-block-ranking';
import { RankingEntryRowSkeleton } from './ranking-entry-row';

/**
 * The Debates space's Best debates block (GEO-3677): Day, This week and All time over one team
 * order, a coverage line for today, and ranker counts from the shared ballot reader (GEO-3686).
 *
 * The block is graph data everyone sees, so only the actions are gated: Rank and Rank the rest
 * need membership of the Debates space. Without it there's no
 * compose entry point at all, so nothing here can send the background membership request that
 * composing does (#3099). Rows never carry vote arrows on this block.
 */

const PAGE = 10;

export type BestDebatesBlockProps = {
  blockId: string;
  spaceId: string;
  /** The block's whole team order (RANK_POSITION), all time, unpaginated. */
  teamOrder: readonly string[];
  /** True until the team order has loaded. */
  isLoadingTeamOrder?: boolean;
  /**
   * Debates membership, from the block state (`canComposeEdit`),
   * which also guards `openRankingCompose` itself.
   */
  canRank: boolean;
  onOpenCompose: (mode: RankingComposeMode, extraParams?: Readonly<Record<string, string>>) => void;
  /**
   * Draws the block's title row with `actions` (the Rank button) at its end. The coverage line sits
   * above it, as in the mockups, so the block draws the header itself rather than its host.
   */
  renderHeader?: (actions: React.ReactNode) => React.ReactNode;
  /** Between the header and the period control: the host's filter and link panels. */
  belowHeader?: React.ReactNode;
};

const defaultHeader = (actions: React.ReactNode) =>
  actions ? <div className="flex items-center justify-end gap-3">{actions}</div> : null;

export function BestDebatesBlock({
  blockId,
  spaceId,
  teamOrder,
  isLoadingTeamOrder = false,
  canRank,
  onOpenCompose,
  renderHeader = defaultHeader,
  belowHeader,
}: BestDebatesBlockProps) {
  const todayKey = useNyTodayKey();
  const dayKeys = React.useMemo(() => recentDayKeys(todayKey), [todayKey]);
  const oldestWindowDay = dayKeys[dayKeys.length - 1];

  const [view, setView] = React.useState<BestDebatesView>('day');
  const [pickedDayKey, setPickedDayKey] = React.useState<string | null>(null);
  const dayKey = pickedDayKey ?? todayKey;

  // The block reads the last seven days only: the day strip is the way to a day (the calendar for
  // older days was taken out on 12 Nov; it can come back with its own read).
  const windowQuery = useBestDebatesWindow({ fromDayKey: oldestWindowDay, toDayKey: todayKey });
  const periodQuery = windowQuery;

  const rankers = useBestDebatesRankers({ blockId, spaceId });
  const isMobile = useIsMobileLayout();
  const ranking = useBestDebatesBlockRanking({ enabled: canRank, blockId, spaceId, isMobile });

  const period: BestDebatesPeriod =
    view === 'all' ? { view: 'all' } : view === 'week' ? { view: 'week', todayKey } : { view: 'day', dayKey };

  const periodDebates = periodQuery.data ?? NO_DEBATES;
  const rows = buildBestDebatesViewRows({
    period,
    teamOrder,
    periodDebates,
    rankerCount: rankers.rankerCount,
  });
  // The viewer's own push-downs count as handled in the coverage line (GEO-3679). Only rankers
  // (flag and membership) have any, so nobody else reads them.
  const { debates: pushedDownDebates } = useMyPushedDownDebates({ blockId: canRank ? blockId : null });
  const pushedDownIds = React.useMemo(() => pushedDownDebates.map(debate => debate.entityId), [pushedDownDebates]);
  const coverage = buildDayCoverage({
    dayKeys,
    teamOrder,
    periodDebates: windowQuery.data ?? NO_DEBATES,
    rankerCount: rankers.rankerCount,
    pushedDownIds,
  });

  const [rankedLimit, setRankedLimit] = React.useState(PAGE);
  const [unrankedLimit, setUnrankedLimit] = React.useState(PAGE);
  React.useEffect(() => {
    setRankedLimit(PAGE);
    setUnrankedLimit(PAGE);
  }, [view, dayKey]);

  const rankedRows = [...rows.ranked, ...rows.awaitingPlace];
  const unplacedRows = rankers.status === 'ready' ? rows.notRanked : rows.unplacedUnknown;
  const visibleRanked = rankedRows.slice(0, rankedLimit);
  const visibleUnplaced = unplacedRows.slice(0, unrankedLimit);

  const nameById = React.useMemo(
    () => new Map(periodDebates.map(debate => [debate.id, debate.name] as const)),
    [periodDebates]
  );
  const { entries } = useRankingEntryEntities(spaceId, [...visibleRanked, ...visibleUnplaced]);
  const entryById = React.useMemo(() => new Map(entries.map(entry => [normId(entry.entityId), entry])), [entries]);
  const displays = useBestDebateDisplays([...visibleRanked, ...visibleUnplaced]);
  const entryFor = (id: string): RankingEntryDisplay | null => {
    const entry = entryById.get(id);
    if (entry) return entry;
    const name = nameById.get(id);
    return name ? { entityId: id, name, description: null, image: null } : null;
  };

  const changeView = (next: BestDebatesView) => {
    if (next === view) return;
    capture('element_changed', {
      source: 'best_debates_block',
      element: 'period',
      value: next,
      previous_value: view,
      block_id: blockId,
      space_id: spaceId,
    });
    setView(next);
    setPickedDayKey(null);
  };

  // The 7 days To rank covers, whole: a ranker's own progress through them (N of M, with To rank's
  // rules), or for everyone else the team's (Preston, 12 Nov).
  const week = coverage.reduce((sum, day) => ({ ranked: sum.ranked + day.ranked, total: sum.total + day.total }), {
    ranked: 0,
    total: 0,
  });
  const personal = ranking.coverage
    ? { ranked: ranking.coverage.total - ranking.coverage.left, total: ranking.coverage.total }
    : null;
  const coverageCounts = canRank ? personal : windowQuery.data ? week : null;
  // GEO-3774: the ranking screen on just the picked day's debates, its To rank list first.
  const selectedDayCoverage = coverage.find(day => day.dayKey === dayKey);
  const rankDay = () => {
    capture('element_clicked', {
      source: 'best_debates_block',
      element_action: 'rank_day',
      block_id: blockId,
      space_id: spaceId,
      day: dayKey === todayKey ? 'today' : dayKey,
      unranked_count: selectedDayCoverage ? selectedDayCoverage.total - selectedDayCoverage.ranked : null,
    });
    onOpenCompose('edit', {
      [BEST_DEBATES_TEAM_VIEW_PARAM]: BEST_DEBATES_TEAM_VIEW_TO_RANK,
      ...rankDayParams(dayKey),
    });
  };
  const rankTheRest = () => {
    capture('element_clicked', {
      source: 'best_debates_block',
      element_action: 'rank_the_rest',
      block_id: blockId,
      space_id: spaceId,
      unranked_count: coverageCounts ? coverageCounts.total - coverageCounts.ranked : null,
    });
    onOpenCompose('edit', { [BEST_DEBATES_TEAM_VIEW_PARAM]: BEST_DEBATES_TEAM_VIEW_TO_RANK });
  };

  // Nothing is said about who ranked what until the reads it rests on are in: an empty list off a
  // pending read would read as "Nobody has ranked". All time is the team order alone, so only Day
  // and This week wait for the period and ballot reads; counts fill in on All time as they arrive.
  const periodLoading =
    (view !== 'all' && (periodQuery.isLoading || rankers.status === 'loading')) || isLoadingTeamOrder;
  const rankersFailed = rankers.status === 'error';
  const periodFailed = view !== 'all' && Boolean(periodQuery.error) && !periodQuery.data;
  // A row's number is its team place, the same in Day, This week and All time.
  const placeOffset = React.useMemo(() => {
    const places = new Map<string, number>();
    teamOrder.forEach(raw => {
      const id = normId(raw);
      if (id && !places.has(id)) places.set(id, places.size + 1);
    });
    return places;
  }, [teamOrder]);

  const renderRow = (id: string, place: number | null) => {
    const entry = entryFor(id);
    const data = displays.get(id);
    const count = rankers.rankerCount(id);
    if (!entry && !data) {
      return (
        <div key={id} className="w-full py-3">
          <RankingEntryRowSkeleton rank={place ?? undefined} />
        </div>
      );
    }
    const rankedBy = count != null && count > 0 ? (rankers.rankersOf?.(id) ?? []) : [];
    const name = data?.title ?? entry?.name ?? 'Untitled debate';
    // Rank and Down rank for rankers only (flag and membership); a debate already yours says so.
    const myRank = ranking.enabled ? ranking.myRankOf(id) : null;
    const isDownRanked = ranking.pushedDownEntityIds.some(other => normId(other) === normId(id));
    const canDownRank = ranking.enabled && myRank == null && !isDownRanked;
    const rankControl = !ranking.enabled ? null : myRank != null ? (
      <span className="ml-1 text-breadcrumb whitespace-nowrap text-grey-04 tabular-nums">You: #{myRank}</span>
    ) : (
      <RankButton name={name} disabled={!ranking.ready} onClick={() => ranking.rank(id)} />
    );
    const row = (
      <BestDebateRow
        entityId={id}
        fallbackName={entry?.name ?? 'Untitled debate'}
        data={data}
        rank={place}
        // A debate opens on its own page, where it plays full screen; the poster plays it here.
        href={NavUtils.toEntity(data?.ownSpaceId ?? spaceId, id)}
        footer={
          // Down rank starts the line under the meta (the block's rows carry no badge).
          canDownRank ? <DownRankButton name={name} onClick={() => ranking.downRank(id)} /> : null
        }
        aside={
          count != null && count > 0 ? (
            <>
              <RankerAvatars rankers={rankedBy} />
              <span
                className="text-breadcrumb whitespace-nowrap text-grey-04 tabular-nums"
                data-testid="best-debates-ranker-count"
              >
                {rankerCountLabel(count)}
              </span>
              {rankControl}
            </>
          ) : (
            rankControl
          )
        }
      />
    );
    return (
      <div key={id} className="w-full py-3" data-testid="best-debates-row" data-entity-id={id}>
        {row}
      </div>
    );
  };

  // On the right of the "Not ranked yet" line (Preston, 16 Nov); on a line of its own when every
  // debate of the day is in the team ranking but the day still has debates.
  const showRankDay = view === 'day' && canRank && (!windowQuery.data || (selectedDayCoverage?.total ?? 0) > 0);
  const rankDayButton = showRankDay ? (
    <Button
      variant="secondary"
      small
      onClick={rankDay}
      data-testid="best-debates-rank-day"
      data-geo-analytics-label="Best debates rank this day"
    >
      Rank this day
    </Button>
  ) : null;

  return (
    // The watch dialog names the debate from the same display data the rows draw.
    <BestDebateDisplaysContext.Provider value={displays}>
      {/* Down rank edits the block's ballot through its batched publish (the popup's and rows'). */}
      <RankingComposeBallotContext.Provider value={ranking.ballot ?? null}>
        <BestDebateWatchProvider
          source="best_debates_block"
          blockId={blockId}
          spaceId={spaceId}
          grading={
            canRank && ranking.grading
              ? {
                  ...ranking.grading,
                  // "Grade your ranking" lives on the ranking screen.
                  onGradeYourRanking: () =>
                    onOpenCompose('edit', { [BEST_DEBATES_GRADE_PARAM]: BEST_DEBATES_GRADE_TIERS }),
                }
              : null
          }
        >
          <div className="flex w-full min-w-0 flex-col gap-4" data-testid="best-debates-block">
            {ranking.dialogs}
            <CoverageLine
              counts={coverageCounts}
              personal={canRank}
              loading={canRank ? !personal : windowQuery.isLoading}
              rankers={rankers}
              onRankTheRest={canRank ? rankTheRest : null}
            />

            <div className="flex flex-col gap-2">
              {renderHeader(
                canRank ? (
                  <Button
                    variant="primary"
                    className={cx(
                      'h-8 shrink-0 !rounded-full border-text bg-text !px-3.5 text-button whitespace-nowrap text-white hover:bg-text/90',
                      DARK_BUTTON_FOCUS_CLASS_NAME
                    )}
                    onClick={() => onOpenCompose('edit')}
                  >
                    Rank
                  </Button>
                ) : null
              )}
              {belowHeader}
              <div className="w-[300px] md:w-full">
                <SegmentedControl
                  label="Period"
                  variant="tinted"
                  options={BEST_DEBATES_VIEWS}
                  value={view}
                  onChange={changeView}
                />
              </div>
            </div>

            {view === 'day' ? (
              <DayStrip
                dayKeys={dayKeys}
                todayKey={todayKey}
                selectedDayKey={dayKey}
                coverage={windowQuery.data ? coverage : null}
                countsKnown={rankers.status === 'ready'}
                onSelect={key => {
                  capture('element_changed', {
                    source: 'best_debates_block',
                    element: 'day',
                    value: key === todayKey ? 'today' : key,
                    block_id: blockId,
                    space_id: spaceId,
                  });
                  setPickedDayKey(key === todayKey ? null : key);
                }}
              />
            ) : null}

            {periodFailed ? (
              <div className="flex items-center gap-3 rounded-lg bg-grey-01 px-4 py-3">
                <p className="text-metadata text-grey-04">Couldn&rsquo;t load these debates.</p>
                <Button variant="secondary" small onClick={() => void periodQuery.refetch()}>
                  Retry
                </Button>
              </div>
            ) : periodLoading ? (
              <div className="flex flex-col gap-3">
                {[1, 2, 3].map(rank => (
                  <RankingEntryRowSkeleton key={rank} rank={rank} />
                ))}
              </div>
            ) : (
              <>
                {rankedRows.length === 0 ? (
                  rankersFailed ? (
                    <div
                      className="flex items-center gap-3 rounded-lg bg-grey-01 px-4 py-3"
                      data-testid="best-debates-rankers-error"
                    >
                      <p className="text-metadata text-grey-04">Couldn&rsquo;t load who ranked these debates.</p>
                      <Button variant="secondary" small onClick={() => void rankers.retry()}>
                        Retry
                      </Button>
                    </div>
                  ) : (
                    <p className="text-metadata text-grey-04">{emptyRankedCopy(view, unplacedRows.length > 0)}</p>
                  )
                ) : (
                  <div className="flex flex-col">
                    {visibleRanked.map(id => renderRow(id, placeOffset.get(id) ?? null))}
                  </div>
                )}
                {rankedRows.length > rankedLimit ? (
                  <ShowMore onClick={() => setRankedLimit(limit => limit + PAGE)} />
                ) : null}

                {view !== 'all' && unplacedRows.length > 0 ? (
                  <section className="flex flex-col gap-3" aria-label="Not ranked yet">
                    <div className="flex items-center gap-3 pt-2">
                      <span className="text-footnoteMedium whitespace-nowrap text-grey-04">
                        {rankers.status === 'ready' ? 'Not ranked yet' : 'Not in the team ranking yet'} ·{' '}
                        {unplacedRows.length}
                      </span>
                      <span className="h-px flex-1 bg-grey-02" aria-hidden />
                      {rankDayButton}
                    </div>
                    <div className="flex flex-col">{visibleUnplaced.map(id => renderRow(id, null))}</div>
                    {unplacedRows.length > unrankedLimit ? (
                      <ShowMore onClick={() => setUnrankedLimit(limit => limit + PAGE)} />
                    ) : null}
                  </section>
                ) : rankDayButton ? (
                  <div className="flex justify-end pt-2">{rankDayButton}</div>
                ) : null}
              </>
            )}
          </div>
        </BestDebateWatchProvider>
      </RankingComposeBallotContext.Provider>
    </BestDebateDisplaysContext.Provider>
  );
}

const NO_DEBATES: PeriodDebate[] = [];

function emptyRankedCopy(view: BestDebatesView, hasUnplaced: boolean): string {
  if (view === 'all') return 'Nobody has ranked a debate yet.';
  if (!hasUnplaced) return view === 'day' ? 'No debates were published on this day.' : 'No debates this week yet.';
  return view === 'day'
    ? 'Nobody has ranked a debate from this day yet.'
    : 'Nobody has ranked a debate from this week yet.';
}

function ShowMore({ onClick }: { onClick: () => void }) {
  return (
    <div>
      <Button variant="secondary" small onClick={onClick}>
        Show more
      </Button>
    </div>
  );
}

function CoverageLine({
  counts,
  personal,
  loading,
  rankers,
  onRankTheRest,
}: {
  counts: { ranked: number; total: number } | null;
  /** The ranker's own line, with Rank the rest; else the team's, with no button. */
  personal: boolean;
  loading: boolean;
  rankers: BestDebatesRankers;
  onRankTheRest: (() => void) | null;
}) {
  if (loading || !counts) return null;

  if (rankers.status === 'error') {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-grey-01 p-3" data-testid="best-debates-coverage">
        <span className="text-metadata text-grey-04">Couldn&rsquo;t check who ranked today&rsquo;s debates.</span>
        <Button variant="secondary" small onClick={() => void rankers.retry()}>
          Retry
        </Button>
      </div>
    );
  }
  // Counts need a ready read; until then a placed-only count would undercount.
  if (rankers.status !== 'ready') return null;
  // Nothing in the whole window: no line at all rather than an empty box.
  if (counts.total === 0) return null;

  const share = (counts.ranked / counts.total) * 100;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-grey-01 p-3" data-testid="best-debates-coverage">
      <span className="text-metadata text-text">
        {personal ? personalCoverageSentence(counts) : teamCoverageSentence(counts)}
      </span>
      <span className="h-1.5 min-w-[120px] flex-1 overflow-hidden rounded-full bg-grey-02" aria-hidden>
        <span className="block h-full bg-text" style={{ width: `${share}%` }} />
      </span>
      {personal && onRankTheRest && counts.ranked < counts.total ? (
        <Button
          variant="primary"
          small
          className="!rounded-full border-text bg-text text-white hover:bg-text/90"
          onClick={onRankTheRest}
        >
          Rank the rest
        </Button>
      ) : null}
    </div>
  );
}

function DayStrip({
  dayKeys,
  todayKey,
  selectedDayKey,
  coverage,
  countsKnown,
  onSelect,
}: {
  dayKeys: readonly string[];
  todayKey: string;
  selectedDayKey: string;
  coverage: ReadonlyArray<{ dayKey: string; ranked: number; total: number }> | null;
  countsKnown: boolean;
  onSelect: (dayKey: string) => void;
}) {
  const byDay = new Map(coverage?.map(day => [day.dayKey, day]) ?? []);

  const caption = (key: string) => {
    const day = byDay.get(key);
    if (!day) return ' ';
    if (day.total === 0) return 'No debates';
    return countsKnown
      ? `${day.ranked} of ${day.total} ranked`
      : `${day.total} ${day.total === 1 ? 'debate' : 'debates'}`;
  };

  return (
    <div
      className="flex [scrollbar-width:none] gap-2 overflow-x-auto p-0.5 [&::-webkit-scrollbar]:hidden"
      role="group"
      aria-label={`Last ${BEST_DEBATES_WINDOW_DAYS} days`}
    >
      {dayKeys.map(key => (
        <DayButton
          key={key}
          label={dayLabel(key, todayKey)}
          caption={caption(key)}
          pressed={selectedDayKey === key}
          onClick={() => onSelect(key)}
        />
      ))}
    </div>
  );
}

function DayButton({
  label,
  caption,
  pressed,
  onClick,
}: {
  label: string;
  caption: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cx(
        'flex min-w-[104px] shrink-0 flex-col gap-0.5 rounded-lg border p-2 text-left transition-colors',
        pressed ? 'border-text bg-white' : 'border-grey-02 bg-white hover:border-grey-03'
      )}
    >
      <span className="text-metadataMedium text-text">{label}</span>
      <span className="text-footnote text-grey-04">{caption}</span>
    </button>
  );
}
