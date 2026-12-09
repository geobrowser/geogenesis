'use client';

import * as React from 'react';

import type { ClaimKind } from '../models';

/** Shortest claim either Add claim form accepts. */
export const ADD_CLAIM_MIN_LENGTH = 4;

export type AddClaimDraftSubmit = (draft: { title: string; kind: ClaimKind; note?: string }) => void;

/**
 * An Add claim form's state and submit, shared by the template's `AddClaimPopover` and the claim
 * page's composer (GEO-3974) so both publish, hold the draft for sign-in and clear the same way —
 * only the drawing differs.
 *
 * `surface` is the analytics surface the held draft is filed under (`addFormAnalytics(label)`).
 */
export function useAddClaimDraft({
  onSubmit,
  holdDraft,
  surface,
}: {
  onSubmit: AddClaimDraftSubmit;
  /** Told as the form submits, with a way to put the draft back (see `EntityActionCallbacks.holdAddDraft`). */
  holdDraft?: (restore: () => void, surface?: string) => void;
  surface: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [title, setTitle] = React.useState('');
  const [kind, setKind] = React.useState<ClaimKind>('fact');
  const [note, setNote] = React.useState('');

  const reset = React.useCallback(() => {
    setTitle('');
    setKind('fact');
    setNote('');
  }, []);

  const canSubmit = title.trim().length >= ADD_CLAIM_MIN_LENGTH;

  const submit = (event?: React.FormEvent) => {
    event?.preventDefault();
    if (!canSubmit) return false;
    const draft = { title, kind, note };
    holdDraft?.(() => {
      setTitle(draft.title);
      setKind(draft.kind);
      setNote(draft.note);
      setOpen(true);
    }, surface);
    onSubmit({ title: title.trim(), kind, note: note.trim() || undefined });
    reset();
    setOpen(false);
    return true;
  };

  return { open, setOpen, title, setTitle, kind, setKind, note, setNote, canSubmit, submit, reset };
}
