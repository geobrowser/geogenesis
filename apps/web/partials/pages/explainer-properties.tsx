'use client';

import * as React from 'react';

import Link from 'next/link';

import { writeName } from '~/core/pages/explainer-store';
import { MARKDOC_SOURCE_PROPERTY_ID, MARKDOC_SOURCE_PROPERTY_NAME } from '~/core/pages/ontology';
import { useMutate } from '~/core/sync/use-mutate';
import { NavUtils } from '~/core/utils/utils';

import { Spacer } from '~/design-system/spacer';

import { EditableHeading } from '~/partials/entity-page/editable-entity-header';
import { EditableEntityPage } from '~/partials/entity-page/editable-entity-page';
import { EntityPageContentContainer } from '~/partials/entity-page/entity-page-content-container';
import { EntityPageInlineDescription } from '~/partials/entity-page/entity-page-inline-description';
import { EntityPageMetadataHeader } from '~/partials/entity-page/entity-page-metadata-header';

const HIDDEN = [MARKDOC_SOURCE_PROPERTY_ID];

/**
 * An Explainer's entity fields in edit mode: name, description, types, properties and relations,
 * from the generic entity editor. Blocks, tabs and comments are left out: the page source replaces
 * blocks and an Explainer shows neither tabs nor comments. The source has its own editor (Page).
 */
export function ExplainerProperties({
  entityId,
  spaceId,
  onOpenPage,
}: {
  entityId: string;
  spaceId: string;
  /** Switches to the page editor; without it (side panel) the row links to the route instead. */
  onOpenPage?: () => void;
}) {
  const { storage } = useMutate();
  const setName = React.useCallback(
    (name: string) => void writeName(storage, entityId, spaceId, name),
    [storage, entityId, spaceId]
  );

  return (
    <div className="px-5 pt-10 pb-16" data-explainer-properties={entityId}>
      <EntityPageContentContainer>
        <div className="space-y-2">
          <EditableHeading spaceId={spaceId} entityId={entityId} onChange={setName} />
          <EntityPageInlineDescription entityId={entityId} spaceId={spaceId} />
          <div className="flex items-center gap-4 text-text">
            <EntityPageMetadataHeader spaceId={spaceId} />
          </div>
        </div>
        <Spacer height={24} />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-grey-02 px-4 py-3">
          <div className="min-w-0">
            <div className="text-metadata text-grey-04">{MARKDOC_SOURCE_PROPERTY_NAME}</div>
            <div className="text-body text-text">Written in the page editor. The name follows the page title.</div>
          </div>
          {onOpenPage ? (
            <button
              type="button"
              onClick={onOpenPage}
              className="rounded-md border border-grey-02 px-2.5 py-1 text-button text-text hover:bg-grey-01"
            >
              Edit page
            </button>
          ) : (
            <Link
              href={NavUtils.toEntity(spaceId, entityId)}
              className="rounded-md border border-grey-02 px-2.5 py-1 text-button text-text hover:bg-grey-01"
            >
              Edit page
            </Link>
          )}
        </div>
        <EditableEntityPage id={entityId} spaceId={spaceId} hiddenPropertyIds={HIDDEN} />
      </EntityPageContentContainer>
    </div>
  );
}
