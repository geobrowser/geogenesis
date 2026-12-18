'use client';

import cx from 'classnames';
import * as React from 'react';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import {
  createTravelTrip,
  updateTravelTrip,
  type TravelTrip,
  type TravelTripItem,
} from '../trips-store';

export interface CreateTripDialogProps {
  open: boolean;
  onClose: () => void;
  /** Optional existing trip to edit instead of creating a new one. */
  editingTrip?: TravelTrip | null;
  /** Optional place to automatically add into the newly created trip. */
  initialItem?: TravelTripItem | null;
  onSaved?: (trip: TravelTrip) => void;
}

const SUGGESTED_NAMES = [
  'Summer in Italy',
  'Tokyo Food & Design Week',
  'Long Weekend in Paris',
  'European Grand Tour',
];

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
  const [dates, setDates] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    if (editingTrip) {
      setName(editingTrip.name);
      setDates(editingTrip.dates ?? '');
      setNotes(editingTrip.notes ?? '');
    } else {
      setName('');
      setDates('');
      setNotes('');
    }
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
      updateTravelTrip(editingTrip.id, {
        name: trimmed,
        dates: dates.trim() || null,
        notes: notes.trim() || null,
      });
      onSaved?.({
        ...editingTrip,
        name: trimmed,
        dates: dates.trim() || null,
        notes: notes.trim() || null,
      });
      onClose();
      return;
    }

    const created = createTravelTrip({
      name: trimmed,
      dates: dates.trim() || undefined,
      notes: notes.trim() || undefined,
      initialItem: initialItem ?? undefined,
    });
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
              maxLength={80}
              value={name}
              onChange={event => setName(event.target.value)}
              placeholder="e.g. Summer in Italy"
              className="mt-1.5 h-10 w-full rounded-lg border border-grey-02 bg-white px-3.5 text-[14px] text-text outline-none transition-colors focus:border-ctaPrimary focus:ring-2 focus:ring-ctaPrimary/15"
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

          <div>
            <label htmlFor="travel-trip-dates" className="block text-[12.5px] font-semibold text-text">
              Dates or season <span className="font-normal text-grey-04">(optional)</span>
            </label>
            <input
              id="travel-trip-dates"
              type="text"
              maxLength={60}
              value={dates}
              onChange={event => setDates(event.target.value)}
              placeholder="e.g. May 12–19 or Autumn 2026"
              className="mt-1.5 h-10 w-full rounded-lg border border-grey-02 bg-white px-3.5 text-[14px] text-text outline-none transition-colors focus:border-ctaPrimary focus:ring-2 focus:ring-ctaPrimary/15"
            />
          </div>

          <div>
            <label htmlFor="travel-trip-notes" className="block text-[12.5px] font-semibold text-text">
              Notes <span className="font-normal text-grey-04">(optional)</span>
            </label>
            <textarea
              id="travel-trip-notes"
              rows={2}
              maxLength={240}
              value={notes}
              onChange={event => setNotes(event.target.value)}
              placeholder="Pace, neighborhood vibe, or must-book reservations…"
              className="mt-1.5 w-full resize-none rounded-lg border border-grey-02 bg-white px-3.5 py-2 text-[14px] text-text outline-none transition-colors focus:border-ctaPrimary focus:ring-2 focus:ring-ctaPrimary/15"
            />
          </div>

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
