import { FEATURED_TAG_ID, TAG_PROPERTY_ID } from '~/core/constants';
import { ID } from '~/core/id';
import type { Entity, Relation, Value } from '~/core/types';

import type { FrozenClaimOrder } from './claim-vote-order';
import { orderTopicClaims } from './topic-claim-order';
import type { ClaimMultiSpaceVotes } from './topic-claim-votes';
import type { TopicClaimSeed, TopicClaimSource } from './topic-template-queries';

/**
 * The pure half of the Topic page's shadow compare against gaia (GEO-3940): which rows the page shows,
 * how they compare with gaia's `topicClaims` and its hourly Featured cache, and whether a difference is
 * explained by votes that moved between the two reads. Nothing here feeds what the page draws.
 */

/** What `useLiveTopicTemplate` hands the shadow compare: values it already has, read for nothing else. */
export type TopicClaimsShadowInputs = {
  /** The rows on screen, in order. */
  displayedClaimSeeds: readonly TopicClaimSeed[];
  /** The same claims in Best order, agenda claims first: what the vote order is made from. */
  orderedClaimSeeds: readonly TopicClaimSeed[];
  agendaLeadCount: number;
  sourceByHex: ReadonlyMap<string, TopicClaimSource>;
  /** The held order (state, so its identity changes only when the hook freezes again). */
  frozenClaimOrder: FrozenClaimOrder | null;
  currentClaimOrderKey: string;
  votesByClaim: ReadonlyMap<string, Pick<ClaimMultiSpaceVotes, 'totalPositive' | 'totalNegative'>> | undefined;
  /**
   * When the vote counts last landed (React Query's `dataUpdatedAt`), 0 before they have. A function,
   * read only by the compare: the hook reading the field itself would subscribe the page to it.
   */
  votesUpdatedAt: () => number;
  signedIn: boolean;
  entity: Pick<Entity, 'relations'> | null | undefined;
};

/** The rows compared: the first this many on screen, the viewer's own rows dropped. */
export const SHADOW_COMPARE_COUNT = 10;

/** One `topicClaims` row as the shadow read asks for it. Ids are as gaia returns them. */
export type GaiaTopicClaim = {
  position: number;
  entityId: string;
  claimSpaceId: string;
  name: string | null;
  claimGroup: string;
  source: string;
  voteCount: number | null;
};

/** One `featuredTopicClaims` row: a claim in a Featured slot of the hourly cache. */
export type FeaturedCacheRow = {
  spaceId: string;
  sectionTopicId: string;
  entityId: string;
  itemPosition: number;
};

const hex = (id: string) => ID.uuidToHex(id);

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const isPosition = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Whether the compare can read this `topicClaims` row. The API marks every field nullable, and a row
 * without its ids or position can't be placed or matched (skipping it would shift every row below it).
 */
export function isUsableGaiaRow(row: unknown): row is GaiaTopicClaim {
  const r = row as Partial<Record<keyof GaiaTopicClaim, unknown>> | null | undefined;
  return !!r && isId(r.entityId) && isId(r.claimSpaceId) && isPosition(r.position);
}

/** Whether the cache compare can read this `featuredTopicClaims` row (same nullable schema). */
export function isUsableCacheRow(row: unknown): row is FeaturedCacheRow {
  const r = row as Partial<Record<keyof FeaturedCacheRow, unknown>> | null | undefined;
  return !!r && isId(r.spaceId) && isId(r.sectionTopicId) && isId(r.entityId) && isPosition(r.itemPosition);
}

const seedKey = (seed: Pick<TopicClaimSeed, 'id' | 'spaceId'>) => `${hex(seed.id)}@${hex(seed.spaceId)}`;
const gaiaKey = (row: Pick<GaiaTopicClaim, 'entityId' | 'claimSpaceId'>) =>
  `${hex(row.entityId)}@${hex(row.claimSpaceId)}`;

/** Drops the viewer's personal-space rows (gaia reads as a visitor) and keeps the first 10, in order. */
export function pageTop10(
  seeds: readonly TopicClaimSeed[],
  sourceByHex: ReadonlyMap<string, TopicClaimSource>
): TopicClaimSeed[] {
  const rows: TopicClaimSeed[] = [];
  for (const seed of seeds) {
    if (sourceByHex.get(hex(seed.id)) === 'viewer') continue;
    rows.push(seed);
    if (rows.length === SHADOW_COMPARE_COUNT) break;
  }
  return rows;
}

/**
 * How the page's top 10 came about. `votes`: it is the vote order of the counts the page drew with.
 * `best_fallback`: the counts weren't in when the list was drawn, so it kept Best order.
 * `changed_after_draw`: the rows changed after the list was drawn (a claim joined, say), so it is
 * neither. Only `votes` counts toward the match rate.
 */
export type PageOrderKind = 'votes' | 'best_fallback' | 'changed_after_draw';

export function pageOrderKind({
  pageTop,
  orderedClaimSeeds,
  agendaLeadCount,
  sourceByHex,
  voteTotalFor,
  changedAfterDraw,
}: {
  pageTop: readonly TopicClaimSeed[];
  orderedClaimSeeds: readonly TopicClaimSeed[];
  agendaLeadCount: number;
  sourceByHex: ReadonlyMap<string, TopicClaimSource>;
  /** The counts the page drew with, or null when it had none. */
  voteTotalFor: ((hex: string) => number) | null;
  changedAfterDraw: boolean;
}): PageOrderKind {
  if (changedAfterDraw) return 'changed_after_draw';
  const pageKeys = pageTop.map(seedKey).join(',');
  if (voteTotalFor) {
    const byVotes = orderTopicClaims({ seeds: orderedClaimSeeds, agendaLeadCount, voteTotalFor });
    if (pageTop10(byVotes, sourceByHex).map(seedKey).join(',') === pageKeys) return 'votes';
  }
  if (pageTop10(orderedClaimSeeds, sourceByHex).map(seedKey).join(',') === pageKeys) return 'best_fallback';
  return 'changed_after_draw';
}

export type Top10Comparison = {
  outcome: 'match' | 'mismatch';
  /** 1-based; null on a match. */
  firstDiffPosition: number | null;
  /** Positions in the top 10 whose claim (or claim space) differs. */
  outOfPlace: number;
  /** Positions with the same claim in the same space but another title. Never a mismatch. */
  titleDifferences: number;
};

/**
 * Compares the page's top 10 with gaia's first 10, position by position, on claim id and the claim's
 * space. A shorter gaia list differs at its first missing position.
 */
export function compareTop10(pageTop: readonly TopicClaimSeed[], gaia: readonly GaiaTopicClaim[]): Top10Comparison {
  const gaiaTop = gaia.slice(0, SHADOW_COMPARE_COUNT);
  const length = Math.max(pageTop.length, gaiaTop.length);
  let firstDiffPosition: number | null = null;
  let outOfPlace = 0;
  let titleDifferences = 0;
  for (let i = 0; i < length; i++) {
    const page = pageTop[i];
    const row = gaiaTop[i];
    if (page && row && seedKey(page) === gaiaKey(row)) {
      if (page.title !== row.name) titleDifferences++;
      continue;
    }
    outOfPlace++;
    firstDiffPosition ??= i + 1;
  }
  return {
    outcome: firstDiffPosition === null ? 'match' : 'mismatch',
    firstDiffPosition,
    outOfPlace,
    titleDifferences,
  };
}

export type MismatchClass = 'vote_drift' | 'order_bug';

/**
 * Tells a difference that votes explain from a real ordering bug. Votes explain it only when the
 * page's own order step, run on the page's claims with gaia's counts (the page's count for a claim
 * gaia didn't return), gives exactly gaia's top 10. "The counts differ" is not enough: gaia putting
 * 6 votes above 11 in the same group is a bug even when both counts moved. A claim in another group
 * (agenda vs the rest) on the two sides is always a bug.
 */
export function classifyMismatch({
  gaia,
  orderedClaimSeeds,
  agendaLeadCount,
  sourceByHex,
  pageVoteTotalFor,
}: {
  gaia: readonly GaiaTopicClaim[];
  orderedClaimSeeds: readonly TopicClaimSeed[];
  agendaLeadCount: number;
  sourceByHex: ReadonlyMap<string, TopicClaimSource>;
  pageVoteTotalFor: (hex: string) => number;
}): MismatchClass {
  const gaiaByHex = new Map<string, GaiaTopicClaim>();
  for (const row of gaia) if (!gaiaByHex.has(hex(row.entityId))) gaiaByHex.set(hex(row.entityId), row);

  for (const [index, seed] of orderedClaimSeeds.entries()) {
    const row = gaiaByHex.get(hex(seed.id));
    if (!row) continue;
    const pageAgenda = index < agendaLeadCount;
    if (pageAgenda !== (row.claimGroup === 'agenda')) return 'order_bug';
  }

  const rederived = orderTopicClaims({
    seeds: orderedClaimSeeds,
    agendaLeadCount,
    voteTotalFor: claimHex => {
      const count = gaiaByHex.get(claimHex)?.voteCount;
      return typeof count === 'number' ? count : pageVoteTotalFor(claimHex);
    },
  });
  const expected = pageTop10(rederived, sourceByHex).map(seedKey).join(',');
  const actual = gaia.slice(0, SHADOW_COMPARE_COUNT).map(gaiaKey).join(',');
  return expected === actual ? 'vote_drift' : 'order_bug';
}

/**
 * Whether the two rows at the first difference carry the same count (gaia's, else the page's): equal
 * counts in another order point at the tie rule, not at votes.
 */
export function tieAtDiff({
  pageTop,
  gaia,
  firstDiffPosition,
  pageVoteTotalFor,
}: {
  pageTop: readonly TopicClaimSeed[];
  gaia: readonly GaiaTopicClaim[];
  firstDiffPosition: number | null;
  pageVoteTotalFor: (hex: string) => number;
}): boolean {
  if (firstDiffPosition === null) return false;
  const page = pageTop[firstDiffPosition - 1];
  const row = gaia[firstDiffPosition - 1];
  if (!page || !row) return false;
  const gaiaVotesOf = (claimHex: string) => {
    const count = gaia.find(r => hex(r.entityId) === claimHex)?.voteCount;
    return typeof count === 'number' ? count : pageVoteTotalFor(claimHex);
  };
  return gaiaVotesOf(hex(page.id)) === gaiaVotesOf(hex(row.entityId));
}

/** `id@space votes=N` for the logged row at a difference: ids only, no titles. */
export function describePageRow(seed: TopicClaimSeed | undefined, votes: (hex: string) => number): string {
  return seed ? `${seedKey(seed)} votes=${votes(hex(seed.id))}` : '-';
}

export function describeGaiaRow(row: GaiaTopicClaim | undefined): string {
  return row ? `${gaiaKey(row)} votes=${row.voteCount ?? '?'} group=${row.claimGroup}` : '-';
}

export type CacheOutcome = 'match' | 'mismatch' | 'not_cached' | 'unavailable';

/**
 * Compares the page's top 10 with the pair's slot in gaia's hourly Featured cache, by claim id (the
 * cache carries no claim space). `not_cached`: the pair has no slot (newly tagged, past the caps, or not
 * a DAO slot). `unavailable`: the read failed or came back empty. Neither is ever a mismatch. The slot
 * is compared for as many rows as it holds, up to 10.
 */
export function compareFeaturedCache({
  pageTop,
  rows,
  topicId,
  spaceId,
}: {
  pageTop: readonly TopicClaimSeed[];
  /** Null when the read failed. */
  rows: readonly FeaturedCacheRow[] | null;
  topicId: string;
  spaceId: string;
}): { outcome: CacheOutcome; firstDiffPosition: number | null; slotInCache: boolean } {
  if (!rows || rows.length === 0) return { outcome: 'unavailable', firstDiffPosition: null, slotInCache: false };
  const slot = rows
    .filter(row => hex(row.spaceId) === hex(spaceId) && hex(row.sectionTopicId) === hex(topicId))
    .sort((a, b) => a.itemPosition - b.itemPosition)
    .slice(0, SHADOW_COMPARE_COUNT);
  if (slot.length === 0) return { outcome: 'not_cached', firstDiffPosition: null, slotInCache: false };
  for (let i = 0; i < slot.length; i++) {
    const page = pageTop[i];
    if (!page || hex(page.id) !== hex(slot[i].entityId)) {
      return { outcome: 'mismatch', firstDiffPosition: i + 1, slotInCache: true };
    }
  }
  return { outcome: 'match', firstDiffPosition: null, slotInCache: true };
}

/** The topic is tagged Featured by this space: the page's own entity, no request. */
export function isFeaturedInSpace(entity: Pick<Entity, 'relations'> | null | undefined, spaceId: string): boolean {
  if (!entity) return false;
  return entity.relations.some(
    relation =>
      relation.isDeleted !== true &&
      ID.equals(relation.type.id, TAG_PROPERTY_ID) &&
      ID.equals(relation.toEntity.id, FEATURED_TAG_ID) &&
      ID.equals(relation.spaceId, spaceId)
  );
}

/**
 * Unpublished local edits on the topic or any compared claim: the page shows staged data gaia can't
 * see, so a compare would report a difference that isn't one.
 */
export function hasLocalEditsFor({
  values,
  relations,
  entityIds,
}: {
  values: readonly Pick<Value, 'isLocal' | 'hasBeenPublished' | 'entity'>[];
  relations: readonly Pick<Relation, 'isLocal' | 'hasBeenPublished' | 'fromEntity' | 'toEntity'>[];
  entityIds: readonly string[];
}): boolean {
  const ids = new Set(entityIds.map(hex));
  const unpublished = (item: { isLocal?: boolean; hasBeenPublished?: boolean }) =>
    item.isLocal === true && item.hasBeenPublished !== true;
  return (
    values.some(value => unpublished(value) && ids.has(hex(value.entity.id))) ||
    relations.some(
      relation => unpublished(relation) && (ids.has(hex(relation.fromEntity.id)) || ids.has(hex(relation.toEntity.id)))
    )
  );
}
