'use client';

import * as React from 'react';

import cx from 'classnames';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import { type TravelTrip, type TravelTripItem, useTripActions } from '../trips-store';
import { TRIP_NAME_MAX } from './trip-model';

export interface CreateTripDialogProps {
  open: boolean;
  onClose: () => void;
  /** Optional existing trip to edit instead of creating a new one. */
  editingTrip?: TravelTrip | null;
  /** Optional place to automatically add into the newly created trip. */
  initialItem?: TravelTripItem | null;
  onSaved?: (trip: TravelTrip) => void;
}

const SUGGESTED_NAMES = ['Summer in Italy', 'Tokyo Food & Design Week', 'Long Weekend in Paris', 'European Grand Tour'];

/**
 * Consumer-friendly modal for naming a new Travel trip (or editing an existing trip).
 */
export function CreateTripDialog({
  open,
  onClose,
  editingTrip = null,
  initialItem = null,
  onSaved,
}: CreateTripDialogProps) {
  const [name, setName] = React.useState('');
  const { createTrip, renameTrip, error } = useTripActions();
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    setName(editingTrip ? editingTrip.name : '');
    const timer = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(timer);
  }, [open, editingTrip]);

  React.useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isEditing = Boolean(editingTrip);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;

    if (editingTrip) {
      renameTrip(editingTrip.id, trimmed);
      onSaved?.({ ...editingTrip, name: trimmed });
      onClose();
      return;
    }

    const created = createTrip({ name: trimmed, initialItem: initialItem ?? undefined });
    if (created) {
      onSaved?.(created);
      onClose();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-trip-dialog-title"
      className="fixed inset-0 z-[10002] flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className={cx(TEMPLATE_CARD_SURFACE, 'w-full max-w-[460px] p-6')}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="create-trip-dialog-title" className="m-0 text-[20px] font-semibold text-text">
              {isEditing ? 'Edit trip' : 'Create a trip'}
            </h2>
            <p className="m-0 mt-1 text-[13.5px] text-grey-04">
              {initialItem
                ? `Name your trip and save ${initialItem.name} to it.`
                : 'Collect destinations, attractions, hotels, and restaurants in one place.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[18px] text-grey-04 transition-colors hover:bg-grey-01 hover:text-text"
          >
            ×
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="travel-trip-name" className="block text-[12.5px] font-semibold text-text">
              Trip name
            </label>
            <input
              ref={inputRef}
              id="travel-trip-name"
              type="text"
              required
              maxLength={TRIP_NAME_MAX}
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder="e.g. Summer in Italy"
              className="mt-1.5 h-10 w-full rounded-lg border border-grey-02 bg-white px-3.5 text-[14px] text-text transition-colors outline-none focus:border-ctaPrimary focus:ring-2 focus:ring-ctaPrimary/15"
            />

            {!isEditing && !name && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {SUGGESTED_NAMES.map(suggestion => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => setName(suggestion)}
                    className="inline-flex h-6 cursor-pointer items-center rounded-full bg-grey-01 px-2.5 text-[11.5px] font-medium text-grey-04 transition-colors hover:bg-ctaTertiary hover:text-ctaPrimary"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            )}
          </div>

          {error && (
            <p role="alert" className="m-0 text-[12.5px] text-red-01">
              {error.message}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-4 text-[13.5px] font-medium text-text transition-colors hover:border-text"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="inline-flex h-9 cursor-pointer items-center rounded-full bg-text px-5 text-[13.5px] font-medium text-white transition-colors hover:bg-ctaPrimary disabled:cursor-not-allowed disabled:opacity-45"
            >
              {isEditing ? 'Save changes' : initialItem ? 'Create & save place' : 'Create trip'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
