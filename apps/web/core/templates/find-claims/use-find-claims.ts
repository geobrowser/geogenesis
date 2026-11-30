'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { useActionContext } from '~/core/action-context-provider';
import { type OperationFailureCode, observeOperation } from '~/core/analytics-operations';
import { usePrivySignIn } from '~/core/hooks/use-privy-sign-in';
import { ID } from '~/core/id';
import { useAccountReadiness } from '~/core/wallet/account-readiness';
import { usePrivy } from '~/core/wallet/auth-hooks';

import type { BuiltTemplateAdd } from '../adapters/template-add-edits';
import type { TemplateAddResult } from '../models';
import { buildFoundClaimsEdits } from './claim-edits';
import type { ClaimDraftView, FoundClaim } from './types';

const ENDPOINT = '/api/templates/claim-drafts';
const WORKING_POLL_MS = 5_000;
const FIND_CLAIMS_SURFACE = 'find_claims';
const OFFLINE = "We couldn't reach the server. Try again.";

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
    source: Pick<FindClaimsSource, 'spaceId'>
  ) => Promise<FindClaimsResult>;
};

type Reply = { status: number; body: { error?: string; draft?: ClaimDraftView | null; first?: boolean } };

async function send(method: 'POST' | 'PATCH', path: string, payload: unknown): Promise<Reply> {
  const response = await fetch(`${ENDPOINT}${path}`, {
    method,
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}

const errorOf = ({ status, body }: Reply): FindClaimsResult =>
  status < 300 ? null : { error: body.error ?? 'Something went wrong. Try again.' };

const failureCode = (status: number): OperationFailureCode =>
  status === 409 ? 'conflict' : status === 400 ? 'invalid_input' : 'unavailable';

const NO_DRAFTS: readonly ClaimDraftView[] = [];

/** "Find claims" for one page: the viewer's server-kept drafts, and what can be done with them. */
export function useFindClaims({
  pageId,
  pageSpaceId,
  enabled,
  publishBuilt,
}: {
  pageId: string;
  pageSpaceId: string;
  enabled: boolean;
  publishBuilt: (added: BuiltTemplateAdd) => Promise<TemplateAddResult>;
}): FindClaimsApi | undefined {
  const queryClient = useQueryClient();
  const { authenticated } = usePrivy();
  const { state, address } = useAccountReadiness();
  // The server reads the wallet session, which is synced by the time the account can write.
  const canRead = enabled && state === 'ready_to_write';
  const actionContext = useActionContext('template_add_form', 'entity', pageId);
  const signInAnalytics = React.useMemo(
    () => ({
      component: 'template_add_form',
      target_type: 'entity',
      target_id: pageId,
      auth_control: 'find_claims',
      auth_intent: 'find_claims',
    }),
    [pageId]
  );
  const promptSignIn = usePrivySignIn(undefined, { analytics: signInAnalytics });

  // Per wallet: an account switch never shows the last one's drafts.
  const queryKey = React.useMemo(
    () => ['claim-drafts', address?.toLowerCase() ?? null, ID.uuidToHex(pageId)] as const,
    [address, pageId]
  );
  const { data } = useQuery({
    queryKey,
    enabled: canRead,
    queryFn: async ({ signal }): Promise<ClaimDraftView[]> => {
      const response = await fetch(`${ENDPOINT}?pageId=${ID.uuidToHex(pageId)}`, {
        credentials: 'same-origin',
        signal,
      });
      if (!response.ok) throw new Error(`claim drafts answered ${response.status}`);
      return ((await response.json()) as { drafts: ClaimDraftView[] }).drafts;
    },
    retry: 1,
    refetchInterval: query => (query.state.data?.some(draft => draft.status === 'working') ? WORKING_POLL_MS : false),
  });
  const drafts = canRead && data ? data : NO_DRAFTS;

  const observe = React.useCallback(() => {
    const context = { ...actionContext(), add_kind: 'found_claims' as const, add_surface: FIND_CLAIMS_SURFACE };
    return observeOperation('find_claims', context.target_type, context.target_id, undefined, context);
  }, [actionContext]);

  /** Puts the server's answer in the list, ahead of a list read that began before it. */
  const write = React.useCallback(
    async (id: string, draft: ClaimDraftView | null | undefined) => {
      if (draft === undefined) return;
      await queryClient.cancelQueries({ queryKey });
      queryClient.setQueryData<ClaimDraftView[]>(queryKey, prev => [
        ...(draft ? [draft] : []),
        ...(prev ?? []).filter(other => other.id !== id),
      ]);
    },
    [queryClient, queryKey]
  );
  const refresh = React.useCallback(() => void queryClient.invalidateQueries({ queryKey }), [queryClient, queryKey]);

  // An import ends while nobody may be watching, so whichever page first shows how it ended reports it.
  const reported = React.useRef(new Set<string>());
  React.useEffect(() => {
    for (const draft of drafts) {
      if (draft.status === 'working') reported.current.delete(draft.id);
      if ((draft.status !== 'ready' && draft.status !== 'failed') || draft.outcomeSeen) continue;
      if (reported.current.has(draft.id)) continue;
      reported.current.add(draft.id);
      const operation = observe();
      send('PATCH', `/${draft.id}`, { action: 'seen' }).then(
        ({ body }) => {
          if (!body.first) return;
          if (draft.status === 'failed') operation.failed('unavailable');
          else operation.succeeded({ mutation_kind: 'ready', item_count: draft.claims.length });
        },
        () => {}
      );
    }
  }, [drafts, observe]);

  const begin = React.useCallback(
    async (request: () => Promise<Reply>): Promise<FindClaimsResult> => {
      const operation = observe();
      try {
        const reply = await request();
        // 202: a new import. 200: one this viewer had already started.
        if (reply.status === 202) {
          if (reply.body.draft?.status === 'failed') operation.failed('unavailable');
          else operation.succeeded({ mutation_kind: 'started' });
        } else if (reply.status >= 300) {
          operation.failed(failureCode(reply.status));
        }
        if (reply.body.draft) await write(reply.body.draft.id, reply.body.draft);
        // A draft that failed to start is reported here, not again when the list shows it.
        if (reply.status === 202 && reply.body.draft?.status === 'failed') {
          reported.current.add(reply.body.draft.id);
          void send('PATCH', `/${reply.body.draft.id}`, { action: 'seen' }).catch(() => {});
        }
        return errorOf(reply);
      } catch {
        operation.failed('unavailable');
        return { error: OFFLINE };
      }
    },
    [observe, write]
  );

  const start = React.useCallback(
    async (source: FindClaimsSource): Promise<FindClaimsResult> => {
      if (!authenticated) {
        promptSignIn();
        return null;
      }
      if (state !== 'ready_to_write') return { error: 'Your account is still loading. Try again in a moment.' };
      return begin(() =>
        send('POST', '', { url: source.url, pageId, pageSpaceId, sourceId: source.id, sourceName: source.name })
      );
    },
    [authenticated, begin, pageId, pageSpaceId, promptSignIn, state]
  );

  const retry = React.useCallback(
    (draft: ClaimDraftView) => begin(() => send('PATCH', `/${draft.id}`, { action: 'retry' })),
    [begin]
  );

  const dismiss = React.useCallback(
    async (draft: ClaimDraftView): Promise<FindClaimsResult> => {
      try {
        const reply = await send('PATCH', `/${draft.id}`, { action: 'dismiss' });
        if (reply.status < 300) await write(draft.id, null);
        else refresh();
        return errorOf(reply);
      } catch {
        return { error: OFFLINE };
      }
    },
    [refresh, write]
  );

  const publish = React.useCallback<FindClaimsApi['publish']>(
    async (draft, claims, source) => {
      const result = await publishBuilt({
        noun: 'claims',
        kind: 'found_claims',
        surface: FIND_CLAIMS_SURFACE,
        quiet: true,
        build: (spaceId, owner) =>
          buildFoundClaimsEdits({
            claims,
            source: { id: draft.sourceId, name: draft.sourceName, spaceId: source.spaceId },
            owner,
            spaceId,
          }),
      });
      if (!result.ok) return { error: result.error };
      // They are published whether or not the draft hears of it; if it doesn't, publishing again
      // writes the same ids.
      await write(draft.id, { ...draft, status: 'published', claims: [], publishedCount: claims.length });
      await send('PATCH', `/${draft.id}`, { action: 'published', count: claims.length }).catch(refresh);
      return null;
    },
    [publishBuilt, refresh, write]
  );

  return React.useMemo(
    () => (enabled ? { drafts, start, retry, dismiss, publish } : undefined),
    [dismiss, drafts, enabled, publish, retry, start]
  );
}
