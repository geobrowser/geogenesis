import type { DataType, ValueOptions } from '~/core/types';

import type { ClaimKind } from '../models';

/** `dismissed` drafts are deleted, so it is not a status. */
export type ClaimDraftStatus = 'working' | 'ready' | 'failed' | 'published';

/** A claim the import found. Ids are minted when it is extracted, so publishing twice rewrites it. */
export type FoundClaim = {
  id: string;
  name: string;
  kind?: ClaimKind;
  description?: string;
  values: { propertyId: string; dataType: DataType; value: string; options?: ValueOptions }[];
  /** Relations to entities that already exist (its Types and Topics). */
  relations: { id: string; entityId: string; typeId: string; toId: string; toSpaceId?: string }[];
  typeLink: { id: string; entityId: string };
  pageLink: { id: string; entityId: string };
  sourceLink: { id: string; entityId: string };
};

export type ClaimDraft = {
  id: string;
  /** Lowercased, from the session cookie. */
  wallet: string;
  /** Dashless hex, as are the other ids. */
  pageId: string;
  pageSpaceId: string;
  sourceId: string;
  sourceName: string;
  /** The space of the card the press came from, when it named one. */
  sourceSpaceId?: string;
  url: string;
  status: ClaimDraftStatus;
  /** Bumped by every write; a write that read an older one is retried. */
  revision: number;
  /** Bumped by a retry, so a runner left from the previous try can't settle this one. */
  attempt: number;
  jobId: string | null;
  error?: string;
  startedAt: number;
  lastPolledAt: number;
  /** Whether a page has reported how this attempt ended (analytics), which happens once. */
  outcomeSeen: boolean;
  claims: FoundClaim[];
  publishedCount?: number;
};

/** What the list endpoint returns. */
export type ClaimDraftView = Pick<
  ClaimDraft,
  | 'id'
  | 'pageId'
  | 'sourceId'
  | 'sourceName'
  | 'sourceSpaceId'
  | 'url'
  | 'status'
  | 'error'
  | 'startedAt'
  | 'outcomeSeen'
  | 'publishedCount'
> & { claims: FoundClaim[] };

export function toDraftView(draft: ClaimDraft): ClaimDraftView {
  const {
    id,
    pageId,
    sourceId,
    sourceName,
    sourceSpaceId,
    url,
    status,
    error,
    startedAt,
    outcomeSeen,
    publishedCount,
    claims,
  } = draft;
  return {
    id,
    pageId,
    sourceId,
    sourceName,
    url,
    status,
    startedAt,
    outcomeSeen,
    claims,
    ...(sourceSpaceId ? { sourceSpaceId } : {}),
    ...(error ? { error } : {}),
    ...(publishedCount !== undefined ? { publishedCount } : {}),
  };
}

/** Holds its wallet + source, so the same source isn't imported twice at once. */
export function isActive(draft: Pick<ClaimDraft, 'status' | 'claims'>): boolean {
  return draft.status === 'working' || (draft.status === 'ready' && draft.claims.length > 0);
}

export type FindClaimsSource = { id: string; name: string; url: string; spaceId?: string };

/** null: it worked. Otherwise what to show the viewer. */
export type FindClaimsResult = { error: string } | null;

export type FindClaimsApi = {
  /** The viewer's drafts for this page. */
  drafts: readonly ClaimDraftView[];
  start: (source: FindClaimsSource) => Promise<FindClaimsResult>;
  retry: (draft: ClaimDraftView) => Promise<FindClaimsResult>;
  dismiss: (draft: ClaimDraftView) => Promise<FindClaimsResult>;
  publish: (
    draft: ClaimDraftView,
    claims: readonly FoundClaim[],
    /** Its rendered card, if there is one: the space for a draft that has none. */
    source: Pick<FindClaimsSource, 'spaceId'>
  ) => Promise<FindClaimsResult>;
};
