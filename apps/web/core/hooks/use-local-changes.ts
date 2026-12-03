'use client';

import { createAtom } from '@xstate/store';
import { useSelector } from '@xstate/store/react';

import * as React from 'react';

import { withoutLocalOnlyPages } from '../pages/local-only';
import { pendingChanges } from '../review/pending-changes';
import { reactiveRelations, reactiveValues, stableStringify } from '../sync/store';
import type { Relation, Value } from '../types';
import { Diff, type EntityDiff } from '../utils/diff';

type UseLocalChangesOptions = {
  mergeWithValues?: Value[];
  mergeWithRelations?: Relation[];
};

const EMPTY_VALUES: Value[] = [];
const EMPTY_RELATIONS: Relation[] = [];

const localChangesStoreTick = createAtom(() => getLocalUnpublishedChangesFingerprint());

export function getLocalUnpublishedChangesFingerprint(): string {
  // Intentionally omit `timestamp`: closing the review side panel persists the editor,
  // which re-writes unchanged values and only bumps timestamps via setValue.
  const values = reactiveValues
    .get()
    .filter(v => v.isLocal === true && v.hasBeenPublished === false)
    .map(v => ({
      id: v.id,
      value: v.value,
      isDeleted: v.isDeleted,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const relations = reactiveRelations
    .get()
    .filter(r => r.isLocal === true && r.hasBeenPublished === false)
    .map(r => ({
      id: r.id,
      isDeleted: r.isDeleted,
      position: r.position,
      fromEntityId: r.fromEntity.id,
      toEntityId: r.toEntity.id,
      typeId: r.type.id,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  return stableStringify({ values, relations });
}

export const useLocalChanges = (
  spaceId?: string,
  version = 0,
  options: UseLocalChangesOptions = {}
): readonly [EntityDiff[], boolean] => {
  const mergeWithValues = options.mergeWithValues ?? EMPTY_VALUES;
  const mergeWithRelations = options.mergeWithRelations ?? EMPTY_RELATIONS;
  const [diffs, setDiffs] = React.useState<EntityDiff[]>([]);
  const [isLoading, setIsLoading] = React.useState(true);
  const storeTick = useSelector(localChangesStoreTick, s => s);
  const lastLoadingKeyRef = React.useRef<string>('');

  React.useEffect(() => {
    if (!spaceId) {
      setDiffs([]);
      setIsLoading(false);
      lastLoadingKeyRef.current = '';
      return;
    }

    const loadingKey = `${spaceId}:${version}`;
    const shouldShowLoading = lastLoadingKeyRef.current !== loadingKey;
    if (shouldShowLoading) {
      lastLoadingKeyRef.current = loadingKey;
      setIsLoading(true);
    }

    let cancelled = false;

    const runDiff = () => {
      const pending = pendingChanges.get();
      const storeValues = pending.values.filter(v => v.spaceId === spaceId);
      const storeRelations = pending.relations.filter(r => r.spaceId === spaceId);

      const mergeValuesForSpace = mergeWithValues.filter(
        v =>
          v.spaceId === spaceId &&
          v.isLocal === true &&
          (v.hasBeenPublished === false || v.hasBeenPublished === undefined)
      );
      const mergeRelationsForSpace = mergeWithRelations.filter(
        r =>
          r.spaceId === spaceId &&
          r.isLocal === true &&
          (r.hasBeenPublished === false || r.hasBeenPublished === undefined)
      );
      // Caller rows skip `pendingChanges`, so they get its Explainer filter here, against the whole store.
      const merged = withoutLocalOnlyPages(mergeValuesForSpace, mergeRelationsForSpace, [
        ...reactiveRelations.get(),
        ...mergeRelationsForSpace,
      ]);

      const storeIds = new Set([...storeValues.map(v => v.id), ...storeRelations.map(r => r.id)]);
      const localValues = [...storeValues, ...merged.values.filter(v => !storeIds.has(v.id))];
      const localRelations = [...storeRelations, ...merged.relations.filter(r => !storeIds.has(r.id))];

      const allRelationsForSpace = reactiveRelations.get().filter(r => r.spaceId === spaceId && !r.isDeleted);

      Diff.fromLocal(spaceId, localValues, localRelations, allRelationsForSpace).then(result => {
        if (!cancelled) {
          setDiffs(result);
          setIsLoading(false);
        }
      });
    };

    const debounceMs = shouldShowLoading ? 0 : 200;
    const timer = setTimeout(runDiff, debounceMs);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [spaceId, version, storeTick, mergeWithValues, mergeWithRelations]);

  return [diffs, isLoading] as const;
};
