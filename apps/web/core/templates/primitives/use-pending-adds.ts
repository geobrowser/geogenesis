'use client';

import * as React from 'react';

import type { TemplateAddResult } from '../models';

/**
 * What a row is drawn from: still publishing, published as `id` in `spaceId`, or `local` on a
 * fixture page that has nothing to publish to.
 */
export type PendingAddState =
  { status: 'pending' } | { status: 'published'; id: string; spaceId: string } | { status: 'local' };

/** The status text a row shows in its meta slot while its publish is in flight. */
export const PUBLISHING_LABEL = 'Publishing…';

let nextPendingId = 0;

function normId(id: string) {
  return id.replace(/-/g, '').toLowerCase();
}

/**
 * The rows the list does not hold yet, by the entity `idOf` says each published as (null: none yet).
 * Once listed, a row is gone for good: a later list that leaves it out mustn't bring it back.
 * `idOf` must be stable.
 */
export function useUnlistedRows<Row>(
  rows: readonly Row[],
  setRows: React.Dispatch<React.SetStateAction<readonly Row[]>>,
  listedIds: readonly string[],
  idOf: (row: Row) => string | null
): readonly Row[] {
  const isUnlisted = React.useMemo(() => {
    const listed = new Set(listedIds.map(normId));
    return (row: Row) => {
      const id = idOf(row);
      return id === null || !listed.has(normId(id));
    };
  }, [idOf, listedIds]);
  const unlisted = React.useMemo(() => rows.filter(isUnlisted), [isUnlisted, rows]);
  React.useEffect(() => {
    if (unlisted.length !== rows.length) setRows(prev => prev.filter(isUnlisted));
  }, [isUnlisted, rows.length, setRows, unlisted.length]);
  return unlisted;
}

const rowId = (row: { id: string }) => row.id;

/**
 * Rows a template `+` added, drawn until the list holds their id: pending, then the published entity,
 * dropped on failure. Without a publish (fixture pages) the row is added as it is.
 */
export function usePendingAdds<Row extends { id: string }>(listedIds: readonly string[]) {
  const [rows, setRows] = React.useState<readonly Row[]>([]);

  const add = React.useCallback(
    (build: (state: PendingAddState) => Omit<Row, 'id'>, publish: Promise<TemplateAddResult> | undefined) => {
      const tempId = `pending-add-${++nextPendingId}`;
      if (!publish) {
        setRows(prev => [{ ...build({ status: 'local' }), id: tempId } as Row, ...prev]);
        return;
      }
      setRows(prev => [{ ...build({ status: 'pending' }), id: tempId } as Row, ...prev]);
      void publish.then(
        result => {
          setRows(prev =>
            result.ok
              ? prev.map(row =>
                  row.id === tempId
                    ? ({
                        ...build({ status: 'published', id: result.id, spaceId: result.spaceId }),
                        id: result.id,
                      } as Row)
                    : row
                )
              : prev.filter(row => row.id !== tempId)
          );
        },
        () => setRows(prev => prev.filter(row => row.id !== tempId))
      );
    },
    []
  );

  const visible = useUnlistedRows(rows, setRows, listedIds, rowId);

  return { rows: visible, add };
}
