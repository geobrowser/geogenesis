import { createAtom } from '@xstate/store';

import { withoutLocalOnlyPages } from '~/core/pages/local-only';
import { reactiveRelations, reactiveValues } from '~/core/sync/store';
import type { Relation, Value } from '~/core/types';

export function isPendingChange(change: Value | Relation): boolean {
  return change.isLocal === true && change.hasBeenPublished === false;
}

/**
 * The local changes review and publish act on: unpublished local rows (deletions included), minus
 * local-only Explainer pages. Every reader of pending changes goes through this, so what is counted,
 * listed, published and marked published is one set.
 */
export function reviewableChanges(
  values: readonly Value[],
  relations: readonly Relation[]
): { values: Value[]; relations: Relation[] } {
  return withoutLocalOnlyPages(values.filter(isPendingChange), relations.filter(isPendingChange), relations);
}

/** `reviewableChanges` over the whole store. */
export const pendingChanges = createAtom(() => reviewableChanges(reactiveValues.get(), reactiveRelations.get()));
