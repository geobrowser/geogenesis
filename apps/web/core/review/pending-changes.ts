import { createAtom } from '@xstate/store';

import { reactiveRelations, reactiveValues } from '~/core/sync/store';
import type { Relation, Value } from '~/core/types';

import { withoutLocalOnly } from './local-only';

export function isPendingChange(change: Value | Relation): boolean {
  return change.isLocal === true && change.hasBeenPublished === false;
}

/**
 * Pending local changes minus Explainer pages: the one set review and publish read, so what is counted,
 * listed, published and marked published always matches.
 */
export function reviewableChanges(
  values: readonly Value[],
  relations: readonly Relation[]
): { values: Value[]; relations: Relation[] } {
  return withoutLocalOnly(values.filter(isPendingChange), relations.filter(isPendingChange), relations);
}

/** `reviewableChanges` over the whole store. */
export const pendingChanges = createAtom(() => reviewableChanges(reactiveValues.get(), reactiveRelations.get()));
