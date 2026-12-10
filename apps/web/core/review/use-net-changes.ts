'use client';

import { createAtom } from '@xstate/store';
import { useSelector } from '@xstate/store/react';

import equal from 'fast-deep-equal';

import { syncedEntities, syncedEntitiesVersion } from '~/core/sync/store';

import { getNetRelations, getNetValues } from './net-changes';
import { pendingChanges } from './pending-changes';

// Track baselines as well as operations: empty hydration can change the net diff
// without writing an operation. Both review surfaces share this projection.
const netChanges = createAtom(
  () => {
    syncedEntitiesVersion.get();
    const pending = pendingChanges.get();
    const values = getNetValues(pending.values, syncedEntities);
    const relations = getNetRelations(pending.relations, syncedEntities);
    const spaceIds = [
      ...new Set([...values.map(value => value.spaceId), ...relations.map(relation => relation.spaceId)]),
    ];
    return { values, relations, spaceIds };
  },
  { compare: equal }
);

export function useNetChanges() {
  return useSelector(netChanges, changes => changes);
}
