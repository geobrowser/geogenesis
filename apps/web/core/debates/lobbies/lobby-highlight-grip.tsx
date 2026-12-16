'use client';

import type { useSortable } from '@dnd-kit/sortable';

import * as React from 'react';

import { debateActionAnalyticsAttributes } from '../matchmaking/hub-analytics';

/**
 * GEO-3995. The Highlighted list's drag handle, apart from the sortable list so the lobby can draw it
 * without loading dnd-kit: a `SortableHighlightRow` (`lobby-highlights-sortable`) provides its
 * listeners, and anywhere else it draws nothing.
 */

export const LOBBY_HIGHLIGHT_REORDER_LABEL = 'Reorder';

type GripProps = {
  setActivatorNodeRef: (node: HTMLElement | null) => void;
  attributes: ReturnType<typeof useSortable>['attributes'];
  listeners: ReturnType<typeof useSortable>['listeners'];
};

export const GripContext = React.createContext<GripProps | null>(null);

/**
 * The drag handle, at the start of the row's "Highlighted by" line. Only inside a sortable row, so
 * members, guests and the block above Explore draw none. A 44px touch target on a phone.
 */
export function HighlightGrip() {
  const grip = React.useContext(GripContext);
  if (!grip) return null;
  return (
    <button
      type="button"
      ref={grip.setActivatorNodeRef}
      {...grip.attributes}
      {...grip.listeners}
      aria-label={LOBBY_HIGHLIGHT_REORDER_LABEL}
      {...debateActionAnalyticsAttributes('hub', 'Lobby reorder highlight', 'moderate_lobby_claim')}
      className="-my-1 -ml-1 grid size-6 shrink-0 cursor-grab touch-none place-items-center rounded text-grey-04 hover:bg-grey-01 hover:text-text active:cursor-grabbing md:-my-2.5 md:-ml-2.5 md:size-11 md:rounded-full md:hover:bg-transparent"
    >
      <GripIcon />
    </button>
  );
}

function GripIcon() {
  return (
    <svg width="8" height="15" viewBox="0 0 8 15" fill="none" aria-hidden>
      {[1.335, 6.675].map(cx =>
        [1.335, 6.675, 12.015].map(cy => <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.335" fill="currentColor" />)
      )}
    </svg>
  );
}
