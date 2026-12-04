'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { useSelector } from '@xstate/store/react';

import { useUserIsEditing } from '~/core/hooks/use-user-is-editing';
import { useMutate } from '~/core/sync/use-mutate';
import { useSyncEngine } from '~/core/sync/use-sync-engine';

import { EntityPageTitle } from './entity-page-title';

export function EditableHeading({
  spaceId,
  entityId,
  fallbackName,
  onChange,
}: {
  spaceId: string;
  entityId: string;
  /** Shown in browse mode when the scoped store has no name yet (e.g. ranking row preview). */
  fallbackName?: string | null;
  /** Replaces the plain name write, for pages that keep the name in step with something else. */
  onChange?: (value: string) => void;
}) {
  const { values } = useSyncEngine();

  const name = useSelector(values, v => {
    return v.find(
      v =>
        v.entity.id === entityId && v.spaceId === spaceId && v.property.id === SystemIds.NAME_PROPERTY && !v.isDeleted
    )?.value;
  });

  const isEditing = useUserIsEditing(spaceId);
  const { storage } = useMutate();

  const onNameChange = (value: string) => {
    if (onChange) onChange(value);
    else storage.entities.name.set(entityId, spaceId, value);
  };

  return (
    <EntityPageTitle
      entityId={entityId}
      // Browse falls back to the preview name; edit must not. A fallback in the textarea
      // reads as a stored name that isn't there, and one keystroke would commit it.
      value={isEditing ? (name ?? '') : (name ?? fallbackName ?? '')}
      isEditing={isEditing}
      onChange={onNameChange}
      className="min-w-0"
    />
  );
}
