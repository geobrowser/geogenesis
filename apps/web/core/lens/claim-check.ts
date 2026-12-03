import { Effect } from 'effect';

import { equals } from '~/core/id/normalize';
import { getBatchEntitySpaces, getEntityNames } from '~/core/io/queries';

import type { FlagDraft } from './draft';

type Claim = NonNullable<FlagDraft['claim']>;
export type ClaimEntity = { name: string | null; spaceIds: string[] };

export type ClaimCheck =
  { kind: 'ok'; claim: Claim } | { kind: 'missing' } | { kind: 'mismatch' } | { kind: 'unavailable' };

/** The claim's name and spaces as the graph has them, or null if it has no such entity. Read-only. */
export async function readClaimEntity(entityId: string): Promise<ClaimEntity | null> {
  const [names, spaces] = await Effect.runPromise(
    Effect.all([getEntityNames([entityId]), getBatchEntitySpaces([entityId])], { concurrency: 2 })
  );
  const named = names.find(row => equals(row.id, entityId));
  if (!named) return null;
  return { name: named.name, spaceIds: spaces.find(row => equals(row.id, entityId))?.spaces ?? [] };
}

/** The draft's claim, checked against the graph: shown only if its name and space match. */
export async function checkClaim(
  claim: Claim,
  read: (entityId: string) => Promise<ClaimEntity | null> = readClaimEntity
): Promise<ClaimCheck> {
  let entity: ClaimEntity | null;
  try {
    entity = await read(claim.entityId);
  } catch {
    return { kind: 'unavailable' };
  }
  if (!entity) return { kind: 'missing' };
  const inSpace = entity.spaceIds.some(id => equals(id, claim.spaceId));
  if (!inSpace || (entity.name ?? '').trim() !== claim.name.trim()) return { kind: 'mismatch' };
  return { kind: 'ok', claim: { ...claim, name: entity.name ?? claim.name } };
}
