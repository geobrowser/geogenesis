import { after } from 'next/server';

import { readWalletSessionLowercase } from '~/core/auth/server/wallet-session';
import { injectConfig } from '~/core/chat/server/inject-client';
import { driveDraft } from '~/core/templates/find-claims/server/runner';
import { startDraft } from '~/core/templates/find-claims/server/start';
import { toDraftView } from '~/core/templates/find-claims/types';

import { isSameOrigin } from '../../../same-origin';
import { spendClaimDraft } from '../rate-limit';
import { json, withStore } from '../shared';

export const runtime = 'nodejs';
export const maxDuration = 300;

/** Records what the viewer did with their draft: published it, dismissed it, retried it, or saw it settle. */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSameOrigin(request)) return json(403, { error: 'Forbidden' });
  const wallet = await readWalletSessionLowercase();
  if (!wallet) return json(401, { error: 'Sign in to find claims.' });
  const { id } = await ctx.params;
  if (!/^[0-9a-f]{32}$/.test(id)) return json(404, { error: 'Not found' });
  const body = (await request.json().catch(() => null)) as { action?: unknown; count?: unknown } | null;

  return withStore(async store => {
    const draft = await store.get(id);
    if (!draft || draft.wallet !== wallet) return json(404, { error: 'Not found' });

    switch (body?.action) {
      case 'published': {
        const count = Number(body.count);
        if (!Number.isInteger(count) || count < 1 || count > draft.claims.length) {
          return json(400, { error: 'Invalid count' });
        }
        // The claims are on chain now.
        const { draft: next, changed } = await store.update(id, current =>
          current.status === 'ready' ? { status: 'published', publishedCount: count, claims: [] } : null
        );
        return changed && next ? json(200, { draft: toDraftView(next) }) : json(409, { error: 'Not ready' });
      }
      case 'dismiss': {
        // Not while it runs: the job would go on costing and its source could be started again.
        const { changed } = await store.update(id, current => (current.status === 'working' ? null : 'delete'));
        return changed ? json(200, { draft: null }) : json(409, { error: 'Still working' });
      }
      case 'seen': {
        const { changed } = await store.update(id, current =>
          current.status !== 'working' && !current.outcomeSeen ? { outcomeSeen: true } : null
        );
        return json(200, { first: changed });
      }
      case 'retry': {
        if (draft.status !== 'failed') return json(409, { error: 'Only a failed search can be retried.' });
        if (!injectConfig()) return json(503, { error: "Finding claims isn't available right now." });
        const result = await startDraft(store, draft, spendClaimDraft(wallet));
        switch (result.kind) {
          case 'limited':
            return json(
              429,
              { error: "You've reached today's limit for finding claims. Try again later." },
              { 'Retry-After': String(result.retryAfterSeconds) }
            );
          case 'elsewhere':
            return json(409, { error: "You're already finding claims in this source on another page." });
          case 'conflict':
            return json(409, { error: 'That changed while it was starting. Try again.' });
          case 'started':
            if (result.draft.status === 'working') after(() => driveDraft(store, result.draft.id));
            return json(202, { draft: toDraftView(result.draft) });
          case 'existing':
            return json(200, { draft: toDraftView(result.draft) });
        }
        break;
      }
    }
    return json(400, { error: 'Unknown action' });
  });
}
