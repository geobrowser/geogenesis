import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { Effect } from 'effect';
import { parse } from 'graphql';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import type { EntityFilter, RelationFilter } from '~/core/gql/graphql';
import { ID } from '~/core/id';
import { NEWEST_ORDER_BY } from '~/core/io/entity-order-by';
import { graphql } from '~/core/io/graphql-client';
import { TEMPLATE_ONTOLOGY, readEntityRelations } from '~/core/templates/ontology';
import type { Entity } from '~/core/types';
import { normId } from '~/core/utils/norm-id';

/** A claim's two stance lists: claims that support it and claims that oppose it. */
export type ClaimStanceSide = 'supporting' | 'opposing';

/** One claim in a stance list: what a row draws and where its vote is read and written. */
export type ClaimStanceRow = {
  entityId: string;
  /** The space the row votes in and links to. */
  spaceId: string;
  name: string;
  /** A "Supported by" / "Opposed by" link the claim itself carries, listed above the rest. */
  curated?: boolean;
};

export type ClaimStancePage = {
  rows: ClaimStanceRow[];
  hasNextPage: boolean;
  endCursor: string | null;
};

/**
 * One side's counts answer: `incoming`, the distinct claims the list pages through, and `overlap`, how
 * many of the ids the list also shows on top (curated rows, this session's adds) that set already holds.
 */
export type ClaimStanceSideCounts = { incoming: number; overlap: number };
export type ClaimStanceCounts = { supporting: ClaimStanceSideCounts; opposing: ClaimStanceSideCounts };

/**
 * What a side's tab shows: the incoming claims, plus the `knownCount` ids listed on top that the
 * incoming set does not hold yet. Membership is decided by id in the same request as `incoming`, so
 * a row is counted once whether or not the indexer has it. `knownCount` is the caller's current set,
 * so a just-published add counts while its re-keyed request is in flight.
 */
export function stanceCount(counts: ClaimStanceSideCounts, knownCount: number): number {
  return counts.incoming + Math.max(0, knownCount - counts.overlap);
}

/** The relation an incoming stance claim carries to the claim it argues about. */
const INCOMING_PROPERTY: Record<ClaimStanceSide, string> = {
  supporting: TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID,
  opposing: TEMPLATE_ONTOLOGY.CLAIM_OPPOSES_PROPERTY_ID,
};

/**
 * The claim's own outgoing links that put another claim on a side — the same properties the claim
 * template reads (`use-live-claim-template.ts`), minus the Related ones, which have no side.
 */
const CURATED_PROPERTIES: Record<ClaimStanceSide, string[]> = {
  supporting: [
    TEMPLATE_ONTOLOGY.SUPPORTED_BY_PROPERTY_ID,
    TEMPLATE_ONTOLOGY.SUPPORTING_ARGUMENTS_PROPERTY_ID,
    TEMPLATE_ONTOLOGY.CLAIM_SUPPORTS_PROPERTY_ID,
  ],
  opposing: [
    TEMPLATE_ONTOLOGY.OPPOSED_BY_PROPERTY_ID,
    TEMPLATE_ONTOLOGY.OPPOSING_ARGUMENTS_PROPERTY_ID,
    TEMPLATE_ONTOLOGY.CLAIM_OPPOSES_PROPERTY_ID,
    TEMPLATE_ONTOLOGY.INVERSE_CLAIMS_PROPERTY_ID,
  ],
};

/** The page space first, then the viewer's personal space when it is a different one (GEO-3836). */
export function claimStanceSpaceIds(pageSpaceId: string, viewerSpaceId: string | null): string[] {
  if (!viewerSpaceId || normId(viewerSpaceId) === normId(pageSpaceId)) return [pageSpaceId];
  return [pageSpaceId, viewerSpaceId];
}

/**
 * Claims with a Supports / Opposes relation to `claimId`, held in one of `spaceIds`.
 *
 * The same scope the claim template's lists use: the *entity* must be in the page (or the viewer's)
 * space, and the relation may come from any space — the template's `where` sets no relation space.
 * One `overlaps` filter over both spaces, so a claim held in both is one row and counts once.
 */
export function claimStanceEntityFilter(claimId: string, side: ClaimStanceSide, spaceIds: string[]): EntityFilter {
  return {
    typeIds: { overlaps: [CLAIM_TYPE_ID] },
    spaceIds: { overlaps: spaceIds.map(normId) },
    relations: { some: { typeId: { is: INCOMING_PROPERTY[side] }, toEntityId: { is: normId(claimId) } } },
  };
}

/** The count of {@link claimStanceEntityFilter}, as a relation filter counted by distinct claim. */
export function claimStanceRelationFilter(
  claimId: string,
  side: ClaimStanceSide,
  spaceIds: string[],
  onlyFromIds?: string[]
): RelationFilter {
  return {
    typeId: { is: INCOMING_PROPERTY[side] },
    toEntityId: { is: normId(claimId) },
    fromEntity: { typeIds: { overlaps: [CLAIM_TYPE_ID] }, spaceIds: { overlaps: spaceIds.map(normId) } },
    ...(onlyFromIds ? { fromEntityId: { in: onlyFromIds.map(normId) } } : {}),
  };
}

/** The claim's own curated rows for a side, in the order the claim lists them, without repeats. */
export function curatedStanceRows(entity: Entity | null, side: ClaimStanceSide, pageSpaceId: string): ClaimStanceRow[] {
  if (!entity) return [];
  const rows: ClaimStanceRow[] = [];
  const seen = new Set<string>([normId(entity.id)]);
  for (const relation of readEntityRelations(entity, CURATED_PROPERTIES[side])) {
    const id = normId(relation.toEntity.id);
    const name = relation.toEntity.name?.trim();
    if (!name || seen.has(id)) continue;
    seen.add(id);
    rows.push({ entityId: relation.toEntity.id, spaceId: relation.toSpaceId ?? pageSpaceId, name, curated: true });
  }
  return rows;
}

const LIST_SOURCE = /* GraphQL */ `
  query ClaimStanceClaims(
    $claimTypeId: UUID!
    $filter: EntityFilter!
    $orderBy: [EntitiesOrderBy!]!
    $first: Int!
    $after: Cursor
  ) {
    entitiesConnection(first: $first, after: $after, typeId: $claimTypeId, filter: $filter, orderBy: $orderBy) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        name
        spaceIds
      }
    }
  }
`;

const COUNT_FIELDS = 'aggregates { distinctCount { fromEntityId } }';

const COUNTS_SOURCE = /* GraphQL */ `
  query ClaimStanceCounts(
    $supporting: RelationFilter!
    $opposing: RelationFilter!
    $supportingCurated: RelationFilter!
    $opposingCurated: RelationFilter!
    $skipSupportingCurated: Boolean!
    $skipOpposingCurated: Boolean!
  ) {
    supporting: relationsConnection(filter: $supporting) { ${COUNT_FIELDS} }
    opposing: relationsConnection(filter: $opposing) { ${COUNT_FIELDS} }
    supportingCurated: relationsConnection(filter: $supportingCurated) @skip(if: $skipSupportingCurated) { ${COUNT_FIELDS} }
    opposingCurated: relationsConnection(filter: $opposingCurated) @skip(if: $skipOpposingCurated) { ${COUNT_FIELDS} }
  }
`;

export const claimStanceClaimsDocument = parse(LIST_SOURCE) as TypedDocumentNode<any, any>;
export const claimStanceCountsDocument = parse(COUNTS_SOURCE) as TypedDocumentNode<any, any>;

type ListResponse = {
  entitiesConnection?: {
    pageInfo?: { hasNextPage?: boolean | null; endCursor?: string | null } | null;
    nodes?: Array<{ id?: string | null; name?: string | null; spaceIds?: string[] | null } | null> | null;
  } | null;
};

/** A page of rows; each votes in the page space when it is there, else in the first scoped space it is in. */
export function decodeClaimStancePage(data: ListResponse, spaceIds: string[]): ClaimStancePage {
  const scoped = spaceIds.map(normId);
  const rows: ClaimStanceRow[] = [];
  for (const node of data.entitiesConnection?.nodes ?? []) {
    const name = node?.name?.trim();
    if (!node?.id || !name) continue;
    const held = new Set((node.spaceIds ?? []).map(normId));
    const spaceId = spaceIds.find((_, index) => held.has(scoped[index])) ?? spaceIds[0];
    rows.push({ entityId: node.id, spaceId, name });
  }
  const pageInfo = data.entitiesConnection?.pageInfo;
  return {
    rows,
    hasNextPage: Boolean(pageInfo?.hasNextPage) && Boolean(pageInfo?.endCursor),
    endCursor: pageInfo?.endCursor ?? null,
  };
}

type CountConnection = { aggregates?: { distinctCount?: { fromEntityId?: string | number | null } | null } | null };

function decodeCount(connection: CountConnection | null | undefined): number {
  const raw = connection?.aggregates?.distinctCount?.fromEntityId;
  const count = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid claim stance count response');
  return count;
}

/** Each side's raw counts; an overlap that was not asked for (no known ids on that side) is 0. */
export function decodeClaimStanceCounts(
  data: {
    supporting?: CountConnection | null;
    opposing?: CountConnection | null;
    supportingCurated?: CountConnection | null;
    opposingCurated?: CountConnection | null;
  },
  known: { supporting: number; opposing: number }
): ClaimStanceCounts {
  const side = (
    incoming: CountConnection | null | undefined,
    overlap: CountConnection | null | undefined,
    n: number
  ): ClaimStanceSideCounts => ({ incoming: decodeCount(incoming), overlap: n > 0 ? decodeCount(overlap) : 0 });
  return {
    supporting: side(data.supporting, data.supportingCurated, known.supporting),
    opposing: side(data.opposing, data.opposingCurated, known.opposing),
  };
}

export async function fetchClaimStancePage({
  claimId,
  side,
  spaceIds,
  first,
  after,
  signal,
}: {
  claimId: string;
  side: ClaimStanceSide;
  spaceIds: string[];
  first: number;
  after: string | null;
  signal?: AbortSignal;
}): Promise<ClaimStancePage> {
  return Effect.runPromise(
    graphql({
      query: claimStanceClaimsDocument,
      decoder: (data: ListResponse) => decodeClaimStancePage(data, spaceIds),
      variables: {
        claimTypeId: CLAIM_TYPE_ID,
        filter: claimStanceEntityFilter(claimId, side, spaceIds),
        // Newest first (GEO-3963 C7), with the id tiebreak that keeps cursors stable.
        orderBy: NEWEST_ORDER_BY,
        first,
        after,
      },
      signal,
    })
  );
}

/**
 * The counts request: each side's incoming set, and the same filter narrowed to the known ids (the
 * `fromEntityId: { in }` overlap), so both numbers come from one snapshot.
 */
export function claimStanceCountsVariables(
  claimId: string,
  spaceIds: string[],
  knownIds: { supporting: string[]; opposing: string[] }
) {
  return {
    supporting: claimStanceRelationFilter(claimId, 'supporting', spaceIds),
    opposing: claimStanceRelationFilter(claimId, 'opposing', spaceIds),
    supportingCurated: claimStanceRelationFilter(claimId, 'supporting', spaceIds, knownIds.supporting),
    opposingCurated: claimStanceRelationFilter(claimId, 'opposing', spaceIds, knownIds.opposing),
    skipSupportingCurated: knownIds.supporting.length === 0,
    skipOpposingCurated: knownIds.opposing.length === 0,
  };
}

export async function fetchClaimStanceCounts({
  claimId,
  spaceIds,
  knownIds,
  signal,
}: {
  claimId: string;
  spaceIds: string[];
  /** Ids the list shows on top of the incoming set (curated rows, this session's adds), deduped. */
  knownIds: { supporting: string[]; opposing: string[] };
  signal?: AbortSignal;
}): Promise<ClaimStanceCounts> {
  return Effect.runPromise(
    graphql({
      query: claimStanceCountsDocument,
      decoder: (data: Parameters<typeof decodeClaimStanceCounts>[0]) =>
        decodeClaimStanceCounts(data, {
          supporting: knownIds.supporting.length,
          opposing: knownIds.opposing.length,
        }),
      variables: claimStanceCountsVariables(claimId, spaceIds, knownIds),
      signal,
    })
  );
}

/** Stable query-key part for a list of ids. */
export function idsKey(ids: readonly string[]): string {
  return ids.map(id => ID.uuidToHex(id).toLowerCase()).join(',');
}
