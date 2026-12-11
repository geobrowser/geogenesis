'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { Effect } from 'effect';

import { COMMENT_MARKDOWN_CONTENT_ID, COMMENT_REPLY_TO_ID, COMMENT_RESOLVED_ID } from '~/core/comment-ids';
import { PLACEHOLDER_SPACE_IMAGE } from '~/core/constants';
import { commentsQueryOptions } from '~/core/hooks/comments-query-options';
import { uuidToHex } from '~/core/id/normalize';
import { getCommentEntitiesViaReplyRelations } from '~/core/io/queries';
import { fetchPersonalSpaceIds } from '~/core/io/subgraph/fetch-personal-space-ids';
import { fetchProfilesBySpaceIds } from '~/core/io/subgraph/fetch-profile';
import { type FlagSlice, flagCandidateSpaceIds, readFlagSlice } from '~/core/lens/flag-slice';
import type { Entity } from '~/core/types';

import type { CommentEntity, CommentWithReplies } from '~/partials/comments/types';

/**
 * Normalize a timestamp from the indexer. The value may be:
 *   - a numeric string of unix seconds (e.g. "1745600000")
 *   - a numeric string of unix milliseconds (e.g. "1745600000000")
 *   - a number (either unit, same heuristic)
 *   - an ISO 8601 string ("2026-04-14T10:00:00Z")
 * Returns an ISO string, or null if the input can't be parsed.
 */
function parseEntityTimestamp(raw: string | number | undefined | null): string | null {
  if (raw == null) return null;
  const asNum = typeof raw === 'number' ? raw : Number(raw);
  if (Number.isFinite(asNum)) {
    // Values under ~1e12 are unix seconds (anything larger in seconds would put us past year 33000);
    // values at or above ~1e12 are already milliseconds.
    const ms = asNum < 1e12 ? asNum * 1000 : asNum;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw === 'string') {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/**
 * Parse a fetched Entity into a CommentEntity.
 * The "Reply To" relations determine both the target entity and any parent comment.
 * - A reply-to pointing to a non-comment entity = the target entity
 * - A reply-to pointing to another comment entity = the parent comment
 *
 * A reply may have "Reply To" relations to ALL ancestor comments (cascading).
 * We identify the immediate parent as the ancestor whose target comment has the highest true nesting
 * depth (computed by traversing the parent chain), using the provided depth map (keyed by canonical id).
 */
function parseCommentEntity(
  entity: Entity,
  commentIdKeySet: Set<string>,
  targetEntityId: string,
  depthMap: Map<string, number>,
  flag: FlagSlice | null = null
): CommentEntity {
  const markdownContent =
    flag?.note ?? entity.values.find(v => v.property.id === COMMENT_MARKDOWN_CONTENT_ID)?.value ?? '';

  const resolvedValue = entity.values.find(v => v.property.id === COMMENT_RESOLVED_ID)?.value;
  const resolved = resolvedValue === '1' || resolvedValue === 'true' || resolvedValue === 'True';

  const replyToType = uuidToHex(COMMENT_REPLY_TO_ID);
  const replyToRelations = entity.relations.filter(r => uuidToHex(r.type.id) === replyToType);

  const targetKey = uuidToHex(targetEntityId);

  const replyToCommentRelations = replyToRelations.filter(r => commentIdKeySet.has(uuidToHex(r.toEntity.id)));

  let replyToCommentRelation = replyToCommentRelations[0] ?? null;
  if (replyToCommentRelations.length > 1) {
    replyToCommentRelation = replyToCommentRelations.reduce((best, r) => {
      const depth = depthMap.get(uuidToHex(r.toEntity.id)) ?? 0;
      const bestDepth = depthMap.get(uuidToHex(best.toEntity.id)) ?? 0;
      return depth > bestDepth ? r : best;
    });
  }

  const replyToEntityRelation = replyToRelations.find(r => uuidToHex(r.toEntity.id) === targetKey);

  // A flag's author is the personal space its slice was read from (`readFlagSlice`).
  const spaceId = flag?.spaceId ?? entity.spaces[0] ?? '';

  return {
    id: entity.id,
    name: entity.name,
    markdownContent,
    targetEntityId,
    targetSpaceId: replyToEntityRelation?.toSpaceId ?? '',
    replyToCommentId: replyToCommentRelation?.toEntity.id ?? null,
    replyToCommentSpaceId: replyToCommentRelation?.toSpaceId ?? null,
    author: {
      spaceId,
      address: spaceId,
      name: null,
      avatarUrl: null,
    },
    createdAt:
      parseEntityTimestamp(entity.createdAt) ?? parseEntityTimestamp(entity.updatedAt) ?? new Date().toISOString(),
    spaceId,
    resolved,
    ...(flag ? { flag: { quote: flag.quote, url: flag.url, pageTitle: flag.pageTitle, stance: flag.stance } } : {}),
  };
}

/** Which of these comments' Web URL spaces are personal; none when the lookup fails, so flags show as comments. */
async function personalFlagSpaces(entities: Entity[], signal?: AbortSignal): Promise<Set<string>> {
  const candidates = flagCandidateSpaceIds(entities);
  if (candidates.length === 0) return new Set();
  try {
    return await fetchPersonalSpaceIds(candidates, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    console.error('Failed to read flag spaces', error);
    return new Set();
  }
}

function buildCommentTree(comments: CommentEntity[]): CommentWithReplies[] {
  const commentMap = new Map<string, CommentWithReplies>();
  const rootComments: CommentWithReplies[] = [];

  for (const comment of comments) {
    commentMap.set(uuidToHex(comment.id), { ...comment, replies: [] });
  }

  for (const comment of comments) {
    const wrapped = commentMap.get(uuidToHex(comment.id))!;
    const parentKey = comment.replyToCommentId ? uuidToHex(comment.replyToCommentId) : null;

    if (parentKey && commentMap.has(parentKey)) {
      commentMap.get(parentKey)!.replies.push(wrapped);
    } else {
      rootComments.push(wrapped);
    }
  }

  // Baseline reply order is oldest-first (thread reading order). The UI applies the active
  // sort and pins session-new comments on top of whatever order is chosen.
  const sortReplies = (items: CommentWithReplies[]) => {
    for (const item of items) {
      item.replies.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
      sortReplies(item.replies);
    }
  };
  sortReplies(rootComments);

  return rootComments;
}

interface UseCommentsOptions {
  entityId: string;
  spaceId: string;
  /**
   * Skip the fetch entirely. For a caller that already knows the count is zero — the claim page's
   * activity feed reads one aggregate for every debate on it — this is the difference between one
   * request and one per row, for rows that would all come back empty.
   */
  enabled?: boolean;
}

/**
 * Fetch all comments targeting a given entity from the server, fully parsed into CommentEntity objects.
 * Shared between the useComments queryFn and the post-publish poller in useCreateComment so both paths
 * apply identical parsing/ID-normalization rules.
 */
export async function fetchCommentEntitiesForTarget(
  entityId: string,
  signal?: AbortController['signal']
): Promise<CommentEntity[]> {
  const loaded = await Effect.runPromise(getCommentEntitiesViaReplyRelations(entityId, signal));
  const targetKey = uuidToHex(entityId);
  const replyToType = uuidToHex(COMMENT_REPLY_TO_ID);

  const allEntities = loaded.filter(entity =>
    entity.relations.some(r => uuidToHex(r.type.id) === replyToType && uuidToHex(r.toEntity.id) === targetKey)
  );

  const personalSpaces = await personalFlagSpaces(allEntities, signal);
  const flags = new Map(allEntities.map(e => [e, readFlagSlice(e, personalSpaces, entityId)]));

  const uniqueSpaceIds = [
    ...new Set(allEntities.map(e => flags.get(e)?.spaceId ?? e.spaces[0]).filter((id): id is string => !!id)),
  ];
  const profileMap = new Map<string, { address: string; name: string | null; avatarUrl: string | null }>();

  if (uniqueSpaceIds.length > 0) {
    const profiles = await Effect.runPromise(fetchProfilesBySpaceIds(uniqueSpaceIds));
    for (const profile of profiles) {
      const avatarUrl = profile.avatarUrl && profile.avatarUrl !== PLACEHOLDER_SPACE_IMAGE ? profile.avatarUrl : null;
      profileMap.set(profile.spaceId, {
        address: profile.address,
        name: profile.name,
        avatarUrl,
      });
    }
  }

  const allCommentIdKeys = new Set(allEntities.map(e => uuidToHex(e.id)));

  const adjacency = new Map<string, string[]>();
  for (const entity of allEntities) {
    const targets = entity.relations
      .filter(r => uuidToHex(r.type.id) === replyToType && allCommentIdKeys.has(uuidToHex(r.toEntity.id)))
      .map(r => uuidToHex(r.toEntity.id));
    adjacency.set(uuidToHex(entity.id), targets);
  }

  const depthMap = new Map<string, number>();
  function computeDepth(commentKey: string): number {
    if (depthMap.has(commentKey)) return depthMap.get(commentKey)!;
    const targets = adjacency.get(commentKey) ?? [];
    if (targets.length === 0) {
      depthMap.set(commentKey, 0);
      return 0;
    }
    const maxParentDepth = Math.max(...targets.map(t => computeDepth(t)));
    const depth = maxParentDepth + 1;
    depthMap.set(commentKey, depth);
    return depth;
  }
  for (const key of allCommentIdKeys) {
    computeDepth(key);
  }

  return allEntities.map(entity => {
    const comment = parseCommentEntity(entity, allCommentIdKeys, entityId, depthMap, flags.get(entity));
    const profileInfo = profileMap.get(comment.spaceId);
    if (profileInfo) {
      comment.author = {
        spaceId: comment.spaceId,
        address: profileInfo.address,
        name: profileInfo.name,
        avatarUrl: profileInfo.avatarUrl,
      };
    }
    return comment;
  });
}

/**
 * Merge server-returned comments with any locally-pending comments still in the cache.
 * A pending row is kept only if the server has not yet returned it (matched by canonical id).
 */
export function mergePendingWithServer(server: CommentEntity[], prev: CommentEntity[] | undefined): CommentEntity[] {
  if (!prev || prev.length === 0) return server;
  const serverIds = new Set(server.map(c => uuidToHex(c.id)));
  const pendingOnly = prev.filter(c => c.isPendingPublish === true && !serverIds.has(uuidToHex(c.id)));
  return pendingOnly.length > 0 ? [...server, ...pendingOnly] : server;
}

export function useComments({ entityId, enabled = true }: UseCommentsOptions) {
  const queryClient = useQueryClient();

  const {
    data: rawComments,
    isLoading,
    error,
    refetch,
  } = useQuery({
    ...commentsQueryOptions(queryClient, entityId),
    enabled: enabled && !!entityId,
  });

  const comments = React.useMemo(() => {
    if (!rawComments) return [];
    return buildCommentTree(rawComments);
  }, [rawComments]);

  const totalCount = React.useMemo(() => {
    return rawComments?.length ?? 0;
  }, [rawComments]);

  return {
    comments,
    totalCount,
    isLoading,
    error: error as Error | null,
    refetch,
  };
}
