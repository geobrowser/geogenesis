'use client';

import * as React from 'react';

import { MAX_MARKDOC_SOURCE_BYTES, markdocSourceBytes } from '~/core/pages/ontology';

export const SOURCE_WRITE_DELAY_MS = 400;

type Pending = { entityId: string; spaceId: string; source: string };

/**
 * The Markdoc source being edited, written to the store debounced and never lost.
 *
 * Typing updates `draft` at once (the preview compiles from it) and writes it after a pause. A write
 * still waiting is done at once on `flush()` (blur, before delete) and whenever the editor stops being
 * the one for this entity: edit mode turned off, the entity or space changed, or unmount. TipTap
 * persists on blur and edit -> view for the same reason (`partials/editor/editor.tsx`).
 *
 * The pending write carries its own entity and space, so a flush after navigating still lands on the
 * page that was edited.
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
