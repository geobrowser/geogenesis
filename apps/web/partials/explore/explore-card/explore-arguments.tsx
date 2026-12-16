'use client';

import * as React from 'react';

import cx from 'classnames';

import {
  type ClaimStanceSide,
  useClaimStanceClaims,
  useClaimStanceCounts,
} from '~/core/claims/stance/use-claim-stance-claims';
import { NavUtils } from '~/core/utils/utils';

import { PrefetchLink as Link } from '~/design-system/prefetch-link';

/**
 * "See more" under an Explore card's results (GEO-3975): a row that opens the claim's top three
 * supporting and top three opposing claims, in the claim page's order (curated first, then newest),
 * each linking to its own claim page.
 *
 * Requests (contract-BC 3): none at feed load, and none for results that are open when the card
 * mounts (a returning voter). The counts — which decide whether there is anything to show — are
 * asked only after a vote cast on this card in this visit, or once the reader taps the row; the
 * lists only once the row is open. When both sides come back empty the row goes away, unless the
 * reader has tapped it.
 */

const SIDES: readonly ClaimStanceSide[] = ['supporting', 'opposing'];
const SIDE_LABEL: Record<ClaimStanceSide, string> = {
  supporting: 'Supporting claims',
  opposing: 'Opposing claims',
};
const EMPTY_LABEL: Record<ClaimStanceSide, string> = {
  supporting: 'No supporting claims yet.',
  opposing: 'No opposing claims yet.',
};
const PREVIEW_SIZE = 3;

const ExploreArgumentsEnabled = React.createContext(true);

/**
 * Leaves "See more" off the Explore cards inside it. The claim page wraps itself in this: its
 * panel already lists every supporting and opposing claim beside the debate.
 */
export function HideExploreArguments({ children }: { children: React.ReactNode }) {
  return <ExploreArgumentsEnabled.Provider value={false}>{children}</ExploreArgumentsEnabled.Provider>;
}

export type ExploreArgumentsState = {
  /** Whether the row is held at all: the results are open. It is collapsed until `shown`. */
  mounted: boolean;
  /** Whether the row is drawn: the results are open and the claim is not known to have no arguments. */
  shown: boolean;
  expanded: boolean;
  toggle: () => void;
  counts: { supporting: number | null; opposing: number | null };
};

/**
 * The row's state, for the results band that hosts it: the band needs `shown` to run the row to the
 * card's bottom edge.
 *
 * `open` is whether the results are open; `votedHere` whether this card's reader voted in this visit
 * (the band's own `animate`), which is what may ask for the counts without a tap.
 */
export function useExploreArguments({
  claimId,
  spaceId,
  open,
  votedHere,
}: {
  claimId: string;
  spaceId: string;
  open: boolean;
  votedHere: boolean;
}): ExploreArgumentsState {
  const enabled = React.useContext(ExploreArgumentsEnabled);
  const [tapped, setTapped] = React.useState(false);
  const [expanded, setExpanded] = React.useState(false);

  const counts = useClaimStanceCounts({ claimId, spaceId, enabled: enabled && open && (votedHere || tapped) });
  const bothEmpty = counts.supporting === 0 && counts.opposing === 0;
  const countsKnown = counts.supporting !== null && counts.opposing !== null;
  // Once tapped the row stays even if both sides come back empty: the columns say so, and the button
  // the reader just pressed (and holds focus) doesn't vanish under them. After a vote here it waits for
  // the counts, so a claim with no arguments (most) never draws a row only to take it away again; a
  // returning voter's row is offered without asking, as the counts are not read until it is tapped.
  const mounted = enabled && open;
  const shown = mounted && (tapped || (votedHere ? countsKnown && !bothEmpty : !bothEmpty));

  const toggle = React.useCallback(() => {
    setTapped(true);
    setExpanded(current => !current);
  }, []);

  return { mounted, shown, expanded: shown && expanded, toggle, counts };
}

export function ExploreArguments({
  claimId,
  spaceId,
  state,
}: {
  claimId: string;
  spaceId: string;
  state: ExploreArgumentsState;
}) {
  const panelId = React.useId();
  if (!state.mounted) return null;
  const { shown, expanded, toggle } = state;
  // Collapsed until shown, then eased open as the results band opens (0fr to 1fr), so a row that
  // arrives with the counts after the band does not push the card's foot down in one step.
  return (
    <div
      aria-hidden={shown ? undefined : true}
      inert={shown ? undefined : true}
      className={cx(
        'grid transition-[grid-template-rows] duration-300 ease-[cubic-bezier(.22,.83,.23,1)] motion-reduce:transition-none',
        shown ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div data-explore-arguments={expanded ? 'open' : 'closed'}>
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={expanded ? panelId : undefined}
            onClick={toggle}
            data-geo-analytics-label={expanded ? 'Explore arguments see less' : 'Explore arguments see more'}
            data-geo-analytics-intent={expanded ? 'collapse_arguments' : 'expand_arguments'}
            className="mt-[var(--card-pad,20px)] flex h-12 w-full items-center justify-center gap-1.5 border-t border-[#ececec] text-[14px] leading-5 font-medium tracking-[-0.15px] text-[#151515] md:h-11"
          >
            {expanded ? 'See less' : 'See more'}
            <svg
              aria-hidden="true"
              viewBox="0 0 12 12"
              className={cx(
                'size-3 transition-transform duration-[160ms] motion-reduce:transition-none',
                expanded && 'rotate-180'
              )}
            >
              <path
                d="m3 4.5 3 3 3-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {expanded ? (
            <div
              id={panelId}
              className={cx(
                'relative grid grid-cols-2 gap-x-10 border-t border-[#ececec] px-[var(--card-pad,20px)] pt-4 pb-3',
                "before:absolute before:top-4 before:bottom-3 before:left-1/2 before:w-px before:bg-[#ececec] before:content-['']",
                'md:grid-cols-1 md:gap-y-4 md:before:hidden'
              )}
            >
              {SIDES.map(side => (
                <ArgumentColumn key={side} claimId={claimId} spaceId={spaceId} side={side} />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ArgumentColumn({ claimId, spaceId, side }: { claimId: string; spaceId: string; side: ClaimStanceSide }) {
  const list = useClaimStanceClaims({ claimId, spaceId, side, pageSize: PREVIEW_SIZE, enabled: true });
  const rows = list.rows.slice(0, PREVIEW_SIZE);
  const loading = list.status === 'pending';
  const count = loading ? null : list.totalCount;
  const headingId = React.useId();

  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <h3 id={headingId} className="m-0 text-[14px] leading-5 font-medium tracking-[-0.15px] text-[#151515]">
        {SIDE_LABEL[side]}
        {count ? <span className="ml-2 text-[#595959] tabular-nums">{count}</span> : null}
      </h3>
      <div className="mt-1.5">
        {loading ? (
          <div role="status" aria-busy="true" aria-label={`Loading ${SIDE_LABEL[side].toLowerCase()}`}>
            {['w-[88%]', 'w-[70%]', 'w-[80%]'].map(width => (
              <div key={width} className="flex h-10 items-center">
                <div className={cx('h-3.5 animate-pulse rounded-[4px] bg-[#efefef]', width)} />
              </div>
            ))}
          </div>
        ) : list.status === 'error' ? (
          <p className="m-0 flex items-center gap-2 py-[9px] text-[14px] leading-[22px] text-[#606060]">
            Couldn&apos;t load these claims.
            <button
              type="button"
              onClick={() => void list.refetch()}
              className="font-medium text-[#151515] underline underline-offset-2"
            >
              Retry
            </button>
          </p>
        ) : rows.length === 0 ? (
          <p className="m-0 py-[9px] text-[15px] leading-[22px] tracking-[-0.2px] text-[#606060]">
            {EMPTY_LABEL[side]}
          </p>
        ) : (
          <ul className="m-0 list-none p-0">
            {rows.map(row => (
              <li key={row.entityId} className="border-t border-[#ececec] first:border-t-0">
                <Link
                  href={NavUtils.toEntity(row.spaceId, row.entityId)}
                  entityId={row.entityId}
                  spaceId={row.spaceId}
                  data-geo-analytics-label="Explore argument"
                  data-geo-analytics-intent="open_claim"
                  className="block py-[9px] text-[15px] leading-[22px] tracking-[-0.2px] text-[#151515] hover:underline"
                >
                  {/* Clamp an inner box with no vertical padding: a clamped box clips at its padding edge, so padding on it would show the top of a third line. */}
                  <span className="line-clamp-2">{row.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
