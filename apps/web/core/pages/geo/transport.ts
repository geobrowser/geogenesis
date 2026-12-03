import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { Effect } from 'effect';

import { graphql } from '~/core/io/graphql-client';
import { queryClient } from '~/core/query-client';

export const EXPLAINER_STALE_MS = 5 * 60_000;
const TIMEOUT_MS = 15_000;

function operationName(doc: TypedDocumentNode<unknown, unknown>): string {
  for (const def of doc.definitions ?? []) {
    if (def.kind === 'OperationDefinition' && def.name) return def.name.value;
  }
  return 'anonymous';
}

/**
 * Run an Explainer document through the app's GraphQL client, cached in the app's React Query
 * client under `['explainer', operation, variables]`.
 *
 * No caller signal is passed through: the request belongs to the cache entry, which the renderer,
 * hover cards and validator share, so one caller giving up (a superseded validation run) must not
 * abort it for the others. Callers that want to stop early check their own signal after awaiting.
 */
export function geoQuery<TResult, TVariables extends Record<string, unknown>>(
  doc: TypedDocumentNode<TResult, TVariables>,
  variables: TVariables
): Promise<TResult> {
  return queryClient.fetchQuery({
    queryKey: ['explainer', operationName(doc as TypedDocumentNode<unknown, unknown>), variables],
    queryFn: ({ signal }) =>
      Effect.runPromise(
        graphql({
          query: doc,
          decoder: (data: TResult) => data,
          variables: variables as never,
          signal,
          timeoutMs: TIMEOUT_MS,
        })
      ),
    staleTime: EXPLAINER_STALE_MS,
    retry: false,
  });
}
