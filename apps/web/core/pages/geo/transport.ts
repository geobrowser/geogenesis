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
 * Run an Explainer document through the app's GraphQL client, cached under ['explainer', op, vars].
 * No caller signal: the request is shared by every reader of the entry, so one caller cannot abort it.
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
