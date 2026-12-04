import * as Effect from 'effect/Effect';
import * as Either from 'effect/Either';

import { DOCUMENTATION_SPACE_ID, PLACEHOLDER_SPACE_IMAGE } from '~/core/constants';
import type { Space } from '~/core/io/dto/spaces';
import { getSpaces, getSpacesWhereMember } from '~/core/io/queries';
import { isAbortError } from '~/core/io/subgraph/errors';
import { fetchEditorSpaceIds } from '~/core/io/subgraph/fetch-editor-space-ids';
import { type FeaturedSpace, fetchFeaturedSpacesShared } from '~/core/io/subgraph/fetch-featured-spaces';
import {
  fetchPendingEditorshipSpaceIds,
  fetchPendingMembershipSpaceIds,
} from '~/core/io/subgraph/fetch-pending-membership-space-ids';
import { normId } from '~/core/utils/norm-id';
import { sortSpaceListByRankNameId } from '~/core/utils/space/browse-space-list-sort';

export type BrowseSpaceRow = {
  id: string;
  name: string;
  image: string | null;
  /** No entity name (same semantics as governance space filter); featured overrides still count as named. */
  unnamed?: boolean;
  pendingLabel?: 'Membership pending' | 'Editorship pending';
};

export type BrowseSidebarData = {
  featured: BrowseSpaceRow[];
  editorOf: BrowseSpaceRow[];
  memberOf: BrowseSpaceRow[];
  documentationImage: string | null;
  /** Personal space id used for membership/editor GraphQL (same as browse “member space”). */
  personalSpaceId: string | null;
  featuredError?: boolean;
};

/**
 * Every space a browse payload lets this reader see, once each: featured first, then the spaces
 * they edit, then the ones they belong to. The Explore route narrows a `spaceIds` request to these
 * rows and the feed's space menu offers them, so both read the list from here rather than each
 * assembling it — a menu built another way could offer a space the route then silently drops.
 */
export function browseSidebarVisibleSpaces(
  browse: Pick<BrowseSidebarData, 'featured' | 'editorOf' | 'memberOf'>
): BrowseSpaceRow[] {
  const seen = new Set<string>();
  const rows: BrowseSpaceRow[] = [];
  for (const row of [...browse.featured, ...browse.editorOf, ...browse.memberOf]) {
    const key = normId(row.id);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  return rows;
}

function toBrowseSpaceRow(space: FeaturedSpace): BrowseSpaceRow {
  return {
    id: space.spaceId,
    name: space.name,
    image: space.image === PLACEHOLDER_SPACE_IMAGE ? null : space.image,
    unnamed: false,
  };
}

function featuredFallbackMap(featuredSpaces: FeaturedSpace[]): Map<string, BrowseSpaceRow> {
  return new Map(featuredSpaces.map(space => [normId(space.spaceId), toBrowseSpaceRow(space)]));
}

export async function fetchSpaceRows(
  ids: string[],
  featuredFallbacks: Map<string, BrowseSpaceRow> = new Map()
): Promise<Map<string, BrowseSpaceRow>> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return new Map();

  const map = new Map<string, BrowseSpaceRow>();
  const result = await Effect.runPromise(Effect.either(getSpaces({ spaceIds: unique, limit: unique.length })));

  if (Either.isLeft(result)) {
    for (const id of unique) {
      const fallback = featuredFallbacks.get(normId(id));
      map.set(id, fallback ? { ...fallback, id } : { id, name: id.slice(0, 8), image: null, unnamed: true });
    }
    return map;
  }

  for (const space of result.right) {
    const rawName = space.entity.name?.trim() ?? '';
    const featuredFallback = featuredFallbacks.get(normId(space.id));
    const unnamed = rawName.length === 0 && !featuredFallback;
    const name = rawName || featuredFallback?.name || space.id.slice(0, 8);
    const resolvedImage =
      space.entity.image && space.entity.image !== PLACEHOLDER_SPACE_IMAGE
        ? space.entity.image
        : (featuredFallback?.image ?? null);
    map.set(space.id, {
      id: space.id,
      name,
      unnamed,
      image: resolvedImage,
    });
  }

  for (const id of unique) {
    if (!map.has(id)) {
      const fallback = featuredFallbacks.get(normId(id));
      map.set(id, fallback ? { ...fallback, id } : { id, name: id.slice(0, 8), image: null, unnamed: true });
    }
  }

  return map;
}

async function fetchBrowseSidebarSources(memberSpaceId: string) {
  const [editorIds, memberSpaces, pendingMemberIds, pendingEditorIds] = await Promise.all([
    fetchEditorSpaceIds(memberSpaceId),
    Effect.runPromise(getSpacesWhereMember(memberSpaceId)),
    fetchPendingMembershipSpaceIds(memberSpaceId).catch(() => [] as string[]),
    fetchPendingEditorshipSpaceIds(memberSpaceId).catch(() => [] as string[]),
  ]);

  return { editorIds, memberSpaces, pendingMemberIds, pendingEditorIds };
}

async function buildBrowseSidebarDataFromSources(
  memberSpaceId: string,
  { editorIds, memberSpaces, pendingMemberIds, pendingEditorIds }: BrowseSidebarSources,
  { featured: featuredSpaces, error: featuredError }: ResolvedFeaturedSpaces
): Promise<BrowseSidebarData> {
  const editorIdSet = new Set(editorIds);
  const pendingMemberIdSet = new Set(pendingMemberIds);
  const pendingEditorIdSet = new Set(pendingEditorIds);

  const memberOnlyIdSet = new Set(
    memberSpaces.map(s => s.id).filter(id => id !== memberSpaceId && !editorIdSet.has(id))
  );

  const editorOfIds = [...editorIdSet];
  for (const id of pendingEditorIdSet) {
    if (!editorIdSet.has(id)) editorOfIds.push(id);
  }

  const memberOfIdSet = new Set(memberOnlyIdSet);
  for (const id of pendingMemberIdSet) {
    if (!editorIdSet.has(id)) memberOfIdSet.add(id);
  }
  const memberOfIds = [...memberOfIdSet];

  const excludedFromFeatured = new Set(
    [memberSpaceId, ...editorIdSet, ...memberOnlyIdSet, ...pendingMemberIdSet, ...pendingEditorIdSet].map(normId)
  );
  const featured = featuredSpaces
    .filter(space => !excludedFromFeatured.has(normId(space.spaceId)))
    .map(toBrowseSpaceRow);

  const allIds = [...new Set([...editorOfIds, ...memberOfIds, DOCUMENTATION_SPACE_ID])];
  const rows = await fetchSpaceRows(allIds, featuredFallbackMap(featuredSpaces));

  const editorOf: BrowseSpaceRow[] = sortSpaceListByRankNameId(
    editorOfIds.map(id => {
      const base = rows.get(id)!;
      return pendingEditorIdSet.has(id) && !editorIdSet.has(id)
        ? { ...base, pendingLabel: 'Editorship pending' as const }
        : base;
    })
  );

  const memberOf: BrowseSpaceRow[] = sortSpaceListByRankNameId(
    memberOfIds.map(id => {
      const base = rows.get(id)!;
      return pendingMemberIdSet.has(id) && !memberOnlyIdSet.has(id)
        ? { ...base, pendingLabel: 'Membership pending' as const }
        : base;
    })
  );

  return {
    featured,
    editorOf,
    memberOf,
    documentationImage: rows.get(DOCUMENTATION_SPACE_ID)?.image ?? null,
    personalSpaceId: memberSpaceId,
    featuredError,
  };
}

type BrowseSidebarSources = {
  editorIds: string[];
  memberSpaces: Space[];
  pendingMemberIds: string[];
  pendingEditorIds: string[];
};

type FeaturedSpacesSource = FeaturedSpace[] | PromiseLike<FeaturedSpace[]>;

type ResolvedFeaturedSpaces = { featured: FeaturedSpace[]; error: boolean };

function resolveFeaturedSpaces(source?: FeaturedSpacesSource): Promise<ResolvedFeaturedSpaces> {
  const promise = source ? Promise.resolve(source) : fetchFeaturedSpacesShared();
  return promise.then(
    featured => ({ featured, error: false }),
    error => {
      // Cancellation must keep propagating so query consumers do not replace a
      // cancelled request with a successful-but-empty sidebar response.
      if (isAbortError(error)) throw error;
      console.error('Unable to load Featured spaces for the Browse sidebar', error);
      return { featured: [], error: true };
    }
  );
}

/**
 * The optional source lets pages that also render the Explore Join-spaces panel
 * share its in-flight traversal rather than querying the Root topic tree twice.
 */
export async function fetchBrowseSidebarData(
  memberSpaceId: string | null | undefined,
  featuredSpacesSource?: FeaturedSpacesSource
): Promise<BrowseSidebarData> {
  const featuredSpacesPromise = resolveFeaturedSpaces(featuredSpacesSource);

  if (!memberSpaceId) {
    const [featured, documentationRows] = await Promise.all([
      featuredSpacesPromise,
      fetchSpaceRows([DOCUMENTATION_SPACE_ID]),
    ]);
    return {
      featured: featured.featured.map(toBrowseSpaceRow),
      editorOf: [],
      memberOf: [],
      documentationImage: documentationRows.get(DOCUMENTATION_SPACE_ID)?.image ?? null,
      personalSpaceId: null,
      featuredError: featured.error,
    };
  }

  const [sources, featured] = await Promise.all([fetchBrowseSidebarSources(memberSpaceId), featuredSpacesPromise]);
  return buildBrowseSidebarDataFromSources(memberSpaceId, sources, featured);
}

export async function fetchBrowseSidebarDataWithMemberSpaces(
  memberSpaceId: string,
  featuredSpacesSource?: FeaturedSpacesSource
): Promise<{ sidebar: BrowseSidebarData; memberSpaces: Space[] }> {
  const [sources, featured] = await Promise.all([
    fetchBrowseSidebarSources(memberSpaceId),
    resolveFeaturedSpaces(featuredSpacesSource),
  ]);
  const sidebar = await buildBrowseSidebarDataFromSources(memberSpaceId, sources, featured);
  return { sidebar, memberSpaces: sources.memberSpaces };
}
