'use client';

import * as React from 'react';

import cx from 'classnames';
import { createPortal } from 'react-dom';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';
import { OverlayCheckIcon, OverlayIconButton, OverlayPlusIcon } from '~/core/templates/space-app';

import { type TravelTripItem, useTravelTrips, useTripActions } from '../trips-store';
import { TRIP_NAME_MAX } from './trip-model';

export interface AddToTripControlProps {
  item: TravelTripItem;
  variant?: 'card' | 'row' | 'hero';
  align?: 'left' | 'right';
}

const POPOVER_WIDTH = 264;

/**
 * Reusable "+ Trip" / "Saved" popover control for cards, list rows, and entity detail heroes.
 * Portals its popover into `document.body` so horizontal scroll galleries never clip it.
 */
export function AddToTripControl({ item, variant = 'card', align = 'right' }: AddToTripControlProps) {
  const trips = useTravelTrips();
  const { createTrip, toggleItem, error, dismissError } = useTripActions();
  const [open, setOpen] = React.useState(false);
  const [quickName, setQuickName] = React.useState('');
  const [coords, setCoords] = React.useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  const popoverRef = React.useRef<HTMLDivElement>(null);

  const savedTrips = React.useMemo(
    () => trips.filter(trip => trip.items.some(existing => existing.id === item.id)),
    [trips, item.id]
  );
  const isSaved = savedTrips.length > 0;

  const updatePosition = React.useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const preferredLeft = align === 'right' ? rect.right - POPOVER_WIDTH : rect.left;
    const clampedLeft = Math.max(12, Math.min(window.innerWidth - POPOVER_WIDTH - 12, preferredLeft));
    const popoverHeight = popoverRef.current?.offsetHeight || 168;
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const openAbove = spaceBelow < popoverHeight && rect.top > popoverHeight + 12;

    if (openAbove) {
      setCoords({ bottom: window.innerHeight - rect.top + 6, left: clampedLeft });
    } else {
      setCoords({ top: rect.bottom + 6, left: clampedLeft });
    }
  }, [align]);

  React.useEffect(() => {
    if (!open) return;
    updatePosition();

    function handleOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open, updatePosition]);

  function handleQuickCreate(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = quickName.trim();
    if (!trimmed) return;
    if (createTrip({ name: trimmed, initialItem: item })) setQuickName('');
  }

  const triggerLabel =
    variant === 'hero'
      ? isSaved
        ? savedTrips.length === 1
          ? `Saved in ${savedTrips[0]!.name}`
          : `Saved in ${savedTrips.length} trips`
        : 'Add to trip'
      : isSaved
        ? 'Saved'
        : 'Trip';

  const popover =
    open && coords && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={`Save ${item.name} to a trip`}
            style={{
              ...(coords.top !== undefined ? { top: coords.top } : {}),
              ...(coords.bottom !== undefined ? { bottom: coords.bottom } : {}),
              left: coords.left,
              width: POPOVER_WIDTH,
            }}
            onClick={event => event.stopPropagation()}
            className={cx(TEMPLATE_CARD_SURFACE, 'fixed z-[10003] p-2.5 text-left')}
          >
            <p className="m-0 px-1.5 pb-1.5 text-[12px] font-semibold text-grey-04">Save to trip</p>

            {trips.length === 0 ? (
              <p className="m-0 px-1.5 pb-2 text-[12.5px] text-grey-04">Name a trip below to start saving places.</p>
            ) : (
              <ul className="m-0 mb-2 max-h-[180px] list-none space-y-0.5 overflow-y-auto p-0">
                {trips.map(trip => {
                  const checked = trip.items.some(existing => existing.id === item.id);
                  return (
                    <li key={trip.id}>
                      <button
                        type="button"
                        onClick={() => toggleItem(trip, item)}
                        className={cx(
                          'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors',
                          checked ? 'bg-ctaTertiary font-medium text-ctaPrimary' : 'text-text hover:bg-grey-01'
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden
                            className={cx(
                              'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px]',
                              checked
                                ? 'border-ctaPrimary bg-ctaPrimary text-white'
                                : 'border-grey-02 bg-white text-transparent'
                            )}
                          >
                            ✓
                          </span>
                          <span className="truncate">{trip.name}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-grey-04">{trip.items.length}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}

            {error && (
              <p
                role="alert"
                className="m-0 flex items-start justify-between gap-2 px-1.5 pb-2 text-[12px] text-red-01"
              >
                <span>{error.message}</span>
                <button
                  type="button"
                  onClick={dismissError}
                  aria-label="Dismiss"
                  className="cursor-pointer text-grey-04"
                >
                  ×
                </button>
              </p>
            )}

            <form onSubmit={handleQuickCreate} className="flex items-center gap-1.5 border-t border-divider pt-2">
              <input
                type="text"
                value={quickName}
                onChange={event => setQuickName(event.target.value)}
                placeholder="New trip name…"
                aria-label="New trip name"
                maxLength={TRIP_NAME_MAX}
                className="h-8 min-w-0 flex-1 rounded-lg border border-grey-02 bg-white px-2.5 text-[12.5px] text-text outline-none focus:border-ctaPrimary"
              />
              <button
                type="submit"
                disabled={!quickName.trim()}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-lg bg-text px-2.5 text-[12px] font-medium text-white transition-colors hover:bg-ctaPrimary disabled:cursor-not-allowed disabled:opacity-40"
              >
                Add
              </button>
            </form>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="relative inline-flex">
      {variant === 'card' ? (
        <OverlayIconButton
          ref={triggerRef}
          tint={isSaved ? '#3963fe' : undefined}
          icon={isSaved ? <OverlayCheckIcon /> : <OverlayPlusIcon />}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={isSaved ? `Manage trips for ${item.name}` : `Add ${item.name} to a trip`}
          title={isSaved ? `Saved in ${savedTrips.map(t => t.name).join(', ')}` : `Add ${item.name} to a trip`}
          onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            setOpen(prev => !prev);
          }}
        />
      ) : (
        <button
          ref={triggerRef}
          type="button"
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-label={isSaved ? `Manage trips for ${item.name}` : `Add ${item.name} to a trip`}
          onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            setOpen(prev => !prev);
          }}
          className={cx(
            'inline-flex cursor-pointer items-center gap-1 rounded-full font-medium transition-colors',
            variant === 'row' &&
              (isSaved
                ? 'h-7 border border-ctaPrimary/25 bg-ctaTertiary px-2.5 text-[11.5px] text-ctaPrimary'
                : 'h-7 border border-grey-02 bg-white px-2.5 text-[11.5px] text-text hover:border-text'),
            variant === 'hero' &&
              (isSaved
                ? 'h-9 border border-ctaPrimary/25 bg-ctaTertiary px-4 text-[13px] text-ctaPrimary'
                : 'h-9 border border-grey-02 bg-white px-4 text-[13px] text-text hover:border-text')
          )}
        >
          <span aria-hidden>{isSaved ? '✓' : '+'}</span>
          <span className="max-w-[180px] truncate">{triggerLabel}</span>
        </button>
      )}

      {popover}
    </div>
  );
}
