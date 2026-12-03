'use client';

import * as React from 'react';

/** Largest source the editor saves (UTF-8 bytes). The local store has no size guard of its own. */
export const MAX_MARKDOC_SOURCE_BYTES = 64 * 1024;

function markdocSourceBytes(source: string): number {
  return new TextEncoder().encode(source).length;
}

export const SOURCE_WRITE_DELAY_MS = 400;

type Pending = { entityId: string; spaceId: string; source: string };

/**
 * The source being edited: shown at once, written debounced, and flushed on blur, before delete, on
 * edit exit, entity or space change and unmount. A pending write keeps the entity and space it was for.
 */
export function useSourceWriter({
  entityId,
  spaceId,
  stored,
  isEditing,
  write,
}: {
  entityId: string;
  spaceId: string;
  /** The source in the store now. */
  stored: string;
  isEditing: boolean;
  write: (entityId: string, spaceId: string, source: string) => void;
}) {
  const [draft, setDraft] = React.useState(stored);
  const [tooLarge, setTooLarge] = React.useState(false);
  const pending = React.useRef<Pending | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const writeRef = React.useRef(write);
  writeRef.current = write;

  const flush = React.useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const p = pending.current;
    pending.current = null;
    if (p) writeRef.current(p.entityId, p.spaceId, p.source);
  }, []);

  // Another entity or space: write what was typed for the old one, then start from the new store value.
  const key = `${entityId}:${spaceId}`;
  const [lastKey, setLastKey] = React.useState(key);
  if (lastKey !== key) {
    setLastKey(key);
    setDraft(stored);
    setTooLarge(false);
  }
  React.useEffect(() => flush, [key, flush]);

  // Leaving edit mode writes at once.
  React.useEffect(() => {
    if (!isEditing) flush();
  }, [isEditing, flush]);

  // Unmount (navigation, the template switching to its browse view) writes at once.
  React.useEffect(() => flush, [flush]);

  // A store change made elsewhere (another tab of this page, a reset) shows when nothing is pending.
  React.useEffect(() => {
    if (!pending.current) setDraft(stored);
  }, [stored]);

  const change = React.useCallback(
    (source: string) => {
      if (markdocSourceBytes(source) > MAX_MARKDOC_SOURCE_BYTES) {
        setTooLarge(true);
        return;
      }
      setTooLarge(false);
      setDraft(source);
      pending.current = { entityId, spaceId, source };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SOURCE_WRITE_DELAY_MS);
    },
    [entityId, spaceId, flush]
  );

  return { draft, change, flush, tooLarge };
}
