import { ID } from '~/core/id';

import {
  type SourceDraft,
  type TemplateAddEdits,
  type TemplateAddOwner,
  buildExistingSourceEdits,
  buildSourceEdits,
  sourceLinkDirection,
} from '../adapters/template-add-edits';
import { findPublisher, lookUpSource } from './source-lookup';
import { fetchSourcePreview } from './source-preview';

export type PreparedSource =
  | { kind: 'edits'; build: (spaceId: string) => TemplateAddEdits }
  | { kind: 'duplicate'; message: string }
  /** This very draft: an earlier try whose publish landed though it looked failed. */
  | { kind: 'landed'; id: string; spaceId: string; name: string };

/** Everything a source add reads before it writes. Throws when the graph can't say whether it is a duplicate. */
export async function prepareSource({
  owner,
  draft,
  pageSpaceId,
  viewerSpaceId,
}: {
  owner: TemplateAddOwner;
  draft: SourceDraft;
  pageSpaceId: string;
  viewerSpaceId: string;
}): Promise<PreparedSource> {
  const found = await lookUpSource({
    url: draft.url,
    pageId: owner.entityId,
    direction: sourceLinkDirection(owner.ownerKind),
    pageSpaceId,
    viewerSpaceId,
    listedIds: draft.listedIds,
  });
  if (found.kind === 'duplicate') {
    if (ID.equals(found.match.id, draft.entityId)) return { ...found.match, kind: 'landed' };
    return {
      kind: 'duplicate',
      message: found.isPage ? 'That link is this page.' : 'That link is already a source on this page.',
    };
  }
  if (found.kind === 'existing') {
    return { kind: 'edits', build: spaceId => buildExistingSourceEdits(owner, found.match, spaceId) };
  }
  const preview = await fetchSourcePreview(draft.url);
  const publisher = await findPublisher(preview?.siteName ?? null, draft.url);
  return { kind: 'edits', build: spaceId => buildSourceEdits(owner, draft, { preview, publisher }, spaceId) };
}
