'use client';

import {
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

import * as React from 'react';

import cx from 'classnames';

import { HubCardLayoutContext } from '../matchmaking/hub-motion';
import { GripContext } from './lobby-highlight-grip';

/**
 * GEO-3995. Hosts reorder the Highlighted list by a grip handle (desktop and phone alike), so the
 * card's own buttons and text, and scrolling a phone, never start a drag. The rows render without the
 * hub list's framer layout animation: two libraries moving one node would make a dropped card jump.
 * Loaded only once a host's list can be sorted, so nobody else downloads dnd-kit; the grip itself
 * lives in `lobby-highlight-grip`.
 */

// Same feel as the rankings list (`ranking-my-ranking-dnd`): a small move starts a pointer drag, a
// press-and-hold a touch one, so a tap on the grip is still a tap.
const POINTER_ACTIVATION = { distance: 8 };
const TOUCH_ACTIVATION = { delay: 250, tolerance: 6 };

/** Where a dragged highlight landed: right after `after`, or at the top for `null`. */
export type HighlightMove = { claimId: string; after: string | null };

/** The move a drop makes of `ids`: the dragged id, and the id now directly above it. */
export function highlightMoveFor(ids: readonly string[], activeId: string, overId: string): HighlightMove | null {
  const from = ids.indexOf(activeId);
  const to = ids.indexOf(overId);
  if (from < 0 || to < 0 || from === to) return null;
  const next = arrayMove([...ids], from, to);
  return { claimId: activeId, after: to === 0 ? null : next[to - 1]! };
}

/** The rows, sortable among themselves. Renders its children in order; each one a `SortableHighlightRow`. */
export function SortableHighlights({
  ids,
  onMove,
  onDragStart,
  onDragDone,
  children,
}: {
  ids: string[];
  onMove: (move: HighlightMove) => void;
  /** A drag began: the caller holds the rows still until `onDragDone`, whatever arrives meanwhile. */
  onDragStart?: () => void;
  /** Dropped (after `onMove`, when it moved anything) or cancelled. */
  onDragDone?: () => void;
  children: React.ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: POINTER_ACTIVATION }),
    useSensor(TouchSensor, { activationConstraint: TOUCH_ACTIVATION }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const onDragEnd = (event: DragEndEvent) => {
    const move = event.over ? highlightMoveFor(ids, String(event.active.id), String(event.over.id)) : null;
    if (move) onMove(move);
    onDragDone?.();
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={() => onDragStart?.()}
      onDragEnd={onDragEnd}
      onDragCancel={() => onDragDone?.()}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        <HubCardLayoutContext.Provider value={false}>
          <div className="flex flex-col gap-2">{children}</div>
        </HubCardLayoutContext.Provider>
      </SortableContext>
    </DndContext>
  );
}

/** One row: moves with the drag, and lifts while it is the one dragged. Its grip is `HighlightGrip`. */
export function SortableHighlightRow({ id, children }: { id: string; children: React.ReactNode }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const grip = React.useMemo(
    () => ({ setActivatorNodeRef, attributes, listeners }),
    [attributes, listeners, setActivatorNodeRef]
  );

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cx('relative', isDragging && 'z-10 rounded-lg shadow-lg ring-1 ring-grey-02')}
      data-dragging={isDragging || undefined}
    >
      <GripContext.Provider value={grip}>{children}</GripContext.Provider>
    </div>
  );
}
