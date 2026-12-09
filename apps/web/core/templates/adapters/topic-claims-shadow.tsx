'use client';

import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import * as React from 'react';

import { Effect, Either } from 'effect';
import { parse } from 'graphql';

import { captureExperimental } from '~/core/analytics';
import { ANALYTICS_BUILD_ID } from '~/core/analytics-opportunities';
import { ID } from '~/core/id';
import { graphql } from '~/core/io/graphql-client';
import { reactiveRelations, reactiveValues } from '~/core/sync/store';

import type { FrozenClaimOrder } from './claim-vote-order';
import { claimVoteTotalFor } from './topic-claim-order';
import {
  type FeaturedCacheRow,
  type GaiaTopicClaim,
  type TopicClaimsShadowInputs,
  classifyMismatch,
  compareFeaturedCache,
  compareTop10,
  describeGaiaRow,
  describePageRow,
  hasLocalEditsFor,
  isFeaturedInSpace,
  isUsableCacheRow,
  isUsableGaiaRow,
  pageOrderKind,
  pageTop10,
  tieAtDiff,
} from './topic-claims-compare';

/**
 * The shadow compare against gaia (GEO-3940), loaded only in a browser with the `topicClaimsShadow`
 * flag on. After the Claims list is drawn and has held still for a moment, it asks gaia's
 * `topicClaims` for the same topic and space, and reads gaia's hourly Featured cache, then records one
 * `experimental.topic_claims_shadow` event. What gaia returns goes into that event and a console line,
 * never into what the page draws. Renders nothing.
 */

export const SHADOW_EVENT = 'experimental.topic_claims_shadow';
export const SHADOW_FEATURE_VERSION = 'geo-3940-v1';
/** The order on screen must hold this long before the read starts; any change restarts the wait. */
export const SHADOW_SETTLE_MS = 2_000;
export const SHADOW_READ_TIMEOUT_MS = 15_000;
/** Pairs compared per tab session at most. */
export const SHADOW_MAX_PAIRS = 5;
/** The whole list, so the rows around the 10th have gaia's counts too; only the first 10 are compared. */
export const SHADOW_CLAIMS_LIMIT = 40;
const CACHE_FIRST = 1_000;
const CACHE_STALE_MS = 10 * 60_000;
const STORAGE_PREFIX = 'geo:topic-claims-shadow:';
const COUNT_KEY = `${STORAGE_PREFIX}count`;

const TOPIC_CLAIMS_QUERY = parse(/* GraphQL */ `
  query TopicClaimsShadow($topicId: UUID!, $spaceId: UUID!, $claimsLimit: Int!) {
    topicClaims(topicId: $topicId, spaceId: $spaceId, claimsLimit: $claimsLimit) {
      position
      entityId
      claimSpaceId
      name
      claimGroup
      source
      voteCount
    }
  }
`) as TypedDocumentNode<
  { topicClaims?: Array<GaiaTopicClaim | null> | null },
  { topicId: string; spaceId: string; claimsLimit: number }
>;

const FEATURED_CACHE_QUERY = parse(/* GraphQL */ `
  query FeaturedTopicClaimsShadow($first: Int!, $claimsLimit: Int!) {
    featuredTopicClaims(first: $first, claimsLimit: $claimsLimit) {
      spaceId
      sectionTopicId
      entityId
      itemPosition
    }
  }
`) as TypedDocumentNode<
  { featuredTopicClaims?: Array<FeaturedCacheRow | null> | null },
  { first: number; claimsLimit: number }
>;

export type TopicClaimsShadowIo = {
  topicClaims: (topicId: string, spaceId: string, signal: AbortSignal) => Promise<GaiaTopicClaim[]>;
  featuredCache: (signal: AbortSignal) => Promise<FeaturedCacheRow[]>;
};

/**
 * Rejects with the client's own error, not the `FiberFailure` that `Effect.runPromise` wraps it in: the
 * wrapper drops `status`, so every failed read would log its class name as `error_code`.
 */
async function run<T>(effect: Effect.Effect<T, unknown>): Promise<T> {
  const result = await Effect.runPromise(Effect.either(effect));
  if (Either.isLeft(result)) throw result.left;
  return result.right;
}

const liveIo: TopicClaimsShadowIo = {
  topicClaims: (topicId, spaceId, signal) =>
    run(
      graphql({
        query: TOPIC_CLAIMS_QUERY,
        variables: { topicId, spaceId, claimsLimit: SHADOW_CLAIMS_LIMIT },
        decoder: data => (data.topicClaims ?? []).flatMap(row => (row ? [row] : [])),
        signal,
        timeoutMs: SHADOW_READ_TIMEOUT_MS,
      })
    ),
  featuredCache: signal =>
    run(
      graphql({
        query: FEATURED_CACHE_QUERY,
        variables: { first: CACHE_FIRST, claimsLimit: 10 },
        decoder: data => (data.featuredTopicClaims ?? []).flatMap(row => (row ? [row] : [])),
        signal,
        timeoutMs: SHADOW_READ_TIMEOUT_MS,
      })
    ),
};

// ---- Once per pair, at most SHADOW_MAX_PAIRS per tab session ----

const comparedThisLoad = new Set<string>();
let cacheRead: { at: number; rows: Promise<FeaturedCacheRow[] | null> } | null = null;

function readSession(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSession(key: string, value: string) {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {}
}

function pairKey(topicId: string, spaceId: string) {
  return `${STORAGE_PREFIX}${ID.uuidToHex(topicId)}:${ID.uuidToHex(spaceId)}`;
}

function sessionCount(): number {
  const count = Number(readSession(COUNT_KEY));
  return Number.isFinite(count) ? count : 0;
}

/** Whether this pair may still be compared. Doesn't use it up. */
function pairAvailable(key: string): boolean {
  if (comparedThisLoad.has(key) || readSession(key) !== null) return false;
  return comparedThisLoad.size < SHADOW_MAX_PAIRS && sessionCount() < SHADOW_MAX_PAIRS;
}

/** Uses the pair up, at the moment its read starts (a read cut short by leaving still counts). */
function claimPair(key: string) {
  comparedThisLoad.add(key);
  writeSession(key, '1');
  writeSession(COUNT_KEY, String(sessionCount() + 1));
}

/** The hourly cache, read once per page load (fresh for 10 minutes), shared by every pair. */
function readFeaturedCache(io: TopicClaimsShadowIo): Promise<FeaturedCacheRow[] | null> {
  if (cacheRead && Date.now() - cacheRead.at < CACHE_STALE_MS) return cacheRead.rows;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SHADOW_READ_TIMEOUT_MS);
  const rows = io
    .featuredCache(controller.signal)
    .then(
      // A row missing a field may belong to any slot, so no slot can be trusted: read as unavailable.
      result => (result.every(isUsableCacheRow) ? result : null),
      () => null
    )
    .finally(() => clearTimeout(timer));
  cacheRead = { at: Date.now(), rows };
  return rows;
}

/** Test-only: forget which pairs this page load compared and the cached Featured read. */
export function resetTopicClaimsShadowForTests() {
  comparedThisLoad.clear();
  cacheRead = null;
}

// ---- Read outcome ----

type LiveRead =
  | { kind: 'rows'; rows: GaiaTopicClaim[] }
  | { kind: 'timeout' }
  | { kind: 'unavailable' }
  | { kind: 'error'; code: string };

function errorText(error: unknown): string {
  if (error instanceof Error) return `${error.name} ${error.message}`;
  return String(error);
}

/** A schema without the field (gaia not deployed there) is `unavailable`, not an error. */
function classifyReadError(error: unknown): LiveRead {
  const text = errorText(error);
  if (/Cannot query field|Unknown argument|Unknown type/i.test(text)) return { kind: 'unavailable' };
  if (/timed out/i.test(text)) return { kind: 'timeout' };
  const status = (error as { status?: unknown } | null)?.status;
  return { kind: 'error', code: typeof status === 'number' ? String(status) : (error as Error)?.name || 'unknown' };
}

async function readLive(
  io: TopicClaimsShadowIo,
  topicId: string,
  spaceId: string,
  signal: AbortSignal
): Promise<LiveRead> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<LiveRead>(resolve => {
    timer = setTimeout(() => resolve({ kind: 'timeout' }), SHADOW_READ_TIMEOUT_MS);
  });
  const read = io
    .topicClaims(topicId, spaceId, signal)
    .then(
      (rows): LiveRead =>
        rows.every(isUsableGaiaRow)
          ? { kind: 'rows', rows: [...rows].sort((a, b) => a.position - b.position) }
          : { kind: 'error', code: 'bad_rows' },
      classifyReadError
    );
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// ---- The component ----

type VoteSnapshot = Pick<TopicClaimsShadowInputs, 'votesByClaim'> & { votesUpdatedAt: number };

function whenVisible(run: () => void): () => void {
  if (document.visibilityState === 'visible') {
    run();
    return () => {};
  }
  const onChange = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', onChange);
    run();
  };
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

function whenIdle(run: () => void): () => void {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(run, { timeout: 5_000 });
    return () => window.cancelIdleCallback(handle);
  }
  const handle = setTimeout(run, 1_000);
  return () => clearTimeout(handle);
}

export type TopicClaimsShadowProps = {
  topicId: string;
  spaceId: string;
  inputs: TopicClaimsShadowInputs;
  /** Test seam; the live reads otherwise. */
  io?: TopicClaimsShadowIo;
};

export default function TopicClaimsShadow({ topicId, spaceId, inputs, io = liveIo }: TopicClaimsShadowProps) {
  const latest = React.useRef(inputs);
  // The counts each held order was drawn with, from the first render that saw that order, so a vote
  // refetch while waiting doesn't change what the page's order is judged against.
  const snapshots = React.useRef(new WeakMap<FrozenClaimOrder, VoteSnapshot>());
  const firstFrozen = React.useRef<FrozenClaimOrder | null>(null);
  const inFlight = React.useRef<AbortController | null>(null);

  const featured = isFeaturedInSpace(inputs.entity, spaceId);
  const frozen = inputs.frozenClaimOrder;
  const settled = frozen !== null && frozen.key === inputs.currentClaimOrderKey;
  const pageTop = pageTop10(inputs.displayedClaimSeeds, inputs.sourceByHex);
  // The settle wait keys on what is on screen, not on object identity: the parent hands over a new
  // `inputs` object on every render.
  const contentKey =
    featured && settled && pageTop.length > 0
      ? `${frozen.key}|${pageTop.map(seed => `${ID.uuidToHex(seed.id)}@${ID.uuidToHex(seed.spaceId)}`).join(',')}`
      : '';

  React.useEffect(() => {
    latest.current = inputs;
    const current = inputs.frozenClaimOrder;
    if (current && !snapshots.current.has(current)) {
      snapshots.current.set(current, { votesByClaim: inputs.votesByClaim, votesUpdatedAt: inputs.votesUpdatedAt() });
    }
    if (current && current.key === inputs.currentClaimOrderKey && firstFrozen.current === null) {
      firstFrozen.current = current;
    }
  });

  React.useEffect(() => () => inFlight.current?.abort(), []);

  React.useEffect(() => {
    if (!contentKey || inFlight.current) return;
    const key = pairKey(topicId, spaceId);
    if (!pairAvailable(key)) return;

    const compare = async () => {
      if (inFlight.current || !pairAvailable(key)) return;
      const now = latest.current;
      // As the read starts, like the rest of `now`.
      const votesUpdatedAtNow = now.votesUpdatedAt();
      const top = pageTop10(now.displayedClaimSeeds, now.sourceByHex);
      if (
        hasLocalEditsFor({
          values: reactiveValues.get(),
          relations: reactiveRelations.get(),
          entityIds: [topicId, ...top.map(seed => seed.id)],
        })
      ) {
        console.info('[topic-claims-shadow]', { skipped: 'local_edits', compared_topic_id: topicId });
        return;
      }

      claimPair(key);
      const controller = new AbortController();
      inFlight.current = controller;
      const started = Date.now();
      // `gaia_ms` times the topicClaims read alone: the cache read runs beside it (first pair of a load
      // only) and would otherwise be counted in when it is the slower of the two.
      let gaiaMs = 0;
      const [live, cacheRows] = await Promise.all([
        readLive(io, topicId, spaceId, controller.signal).then(result => {
          gaiaMs = Date.now() - started;
          return result;
        }),
        readFeaturedCache(io),
      ]);
      // Left before the reads landed: nothing is logged (the pair stays used).
      if (controller.signal.aborted) return;

      const heldOrder = now.frozenClaimOrder;
      const snapshot = (heldOrder && snapshots.current.get(heldOrder)) ?? {
        votesByClaim: now.votesByClaim,
        votesUpdatedAt: votesUpdatedAtNow,
      };
      const pageVotes = snapshot.votesByClaim ? claimVoteTotalFor(snapshot.votesByClaim) : () => 0;
      const changedAfterDraw = firstFrozen.current !== null && heldOrder !== firstFrozen.current;
      const properties: Record<string, unknown> = {
        compared_topic_id: ID.uuidToHex(topicId),
        compared_space_id: ID.uuidToHex(spaceId),
        compared_count: top.length,
        page_order: pageOrderKind({
          pageTop: top,
          orderedClaimSeeds: now.orderedClaimSeeds,
          agendaLeadCount: now.agendaLeadCount,
          sourceByHex: now.sourceByHex,
          voteTotalFor: snapshot.votesByClaim ? pageVotes : null,
          changedAfterDraw,
        }),
        page_votes_age_ms: snapshot.votesUpdatedAt > 0 ? started - snapshot.votesUpdatedAt : null,
        votes_refetched_before_read: votesUpdatedAtNow !== snapshot.votesUpdatedAt,
        gaia_ms: gaiaMs,
        signed_in: now.signedIn,
        feature_version: SHADOW_FEATURE_VERSION,
        build_id: ANALYTICS_BUILD_ID,
      };

      if (live.kind === 'rows') {
        const result = compareTop10(top, live.rows);
        properties.outcome = result.outcome;
        properties.gaia_count = live.rows.length;
        properties.first_diff_position = result.firstDiffPosition;
        properties.out_of_place = result.outOfPlace;
        properties.title_differences = result.titleDifferences;
        if (result.outcome === 'mismatch' && result.firstDiffPosition !== null) {
          properties.mismatch_class = classifyMismatch({
            gaia: live.rows,
            orderedClaimSeeds: now.orderedClaimSeeds,
            agendaLeadCount: now.agendaLeadCount,
            sourceByHex: now.sourceByHex,
            pageVoteTotalFor: pageVotes,
          });
          properties.tie_at_diff = tieAtDiff({
            pageTop: top,
            gaia: live.rows,
            firstDiffPosition: result.firstDiffPosition,
            pageVoteTotalFor: pageVotes,
          });
          properties.page_at_diff = describePageRow(top[result.firstDiffPosition - 1], pageVotes);
          properties.gaia_at_diff = describeGaiaRow(live.rows[result.firstDiffPosition - 1]);
        }
      } else {
        properties.outcome = live.kind;
        if (live.kind === 'error') properties.error_code = live.code;
      }

      const cache = compareFeaturedCache({ pageTop: top, rows: cacheRows, topicId, spaceId });
      properties.cache_outcome = cache.outcome;
      properties.cache_first_diff_position = cache.firstDiffPosition;
      properties.slot_in_cache = cache.slotInCache;

      console.info('[topic-claims-shadow]', properties);
      try {
        captureExperimental(SHADOW_EVENT, properties);
      } catch {}
    };

    // Held still for the settle wait, then the page is visible (a background tab waits to be shown),
    // then the browser is idle. Each step keeps its own cancel: a visible tab runs the idle step inside
    // `whenVisible`, before its no-op cancel is returned, so one shared variable would lose the idle one.
    let cancelVisible = () => {};
    let cancelIdle = () => {};
    const settleTimer = setTimeout(() => {
      cancelVisible = whenVisible(() => {
        cancelIdle = whenIdle(() => {
          // Rows gaia can't place are screened out above; this catches anything else, so a fault in the
          // compare logs one error event instead of an unhandled rejection that leaves no trace.
          compare().catch((error: unknown) => {
            // Used up like any compared pair, so a fault that hits before the read logs once, not on
            // every later change to the list.
            if (pairAvailable(key)) claimPair(key);
            const properties = {
              compared_topic_id: ID.uuidToHex(topicId),
              compared_space_id: ID.uuidToHex(spaceId),
              outcome: 'error',
              error_code: 'compare_failed',
              feature_version: SHADOW_FEATURE_VERSION,
              build_id: ANALYTICS_BUILD_ID,
            };
            console.info('[topic-claims-shadow]', properties, error);
            try {
              captureExperimental(SHADOW_EVENT, properties);
            } catch {}
          });
        });
      });
    }, SHADOW_SETTLE_MS);

    return () => {
      clearTimeout(settleTimer);
      cancelVisible();
      cancelIdle();
    };
  }, [contentKey, io, spaceId, topicId]);

  return null;
}
