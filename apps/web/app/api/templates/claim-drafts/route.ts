// "Find claims" on a page's source (GEO-3862). POST starts an import the server runs and keeps as a
// draft; GET lists the viewer's drafts for a page. Nothing here signs: the browser publishes.
import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { after } from 'next/server';

import { readWalletSessionLowercase } from '~/core/auth/server/wallet-session';
import { injectConfig } from '~/core/chat/server/inject-client';
import { ID } from '~/core/id';
import { isFetchableUrl } from '~/core/server/public-fetch';
import { advanceDraft, driveDraft } from '~/core/templates/find-claims/server/runner';
import { startDraft } from '~/core/templates/find-claims/server/start';
import { toDraftView } from '~/core/templates/find-claims/types';
import { cleanSourceUrl, sourceHostname } from '~/core/templates/source-add/source-url';

import { isSameOrigin } from '../../same-origin';
import { spendClaimDraft } from './rate-limit';
import { json, withStore } from './shared';

export const runtime = 'nodejs';
// What `after()` may use to drive a job. A read or the sweep finishes one that outlives it.
export const maxDuration = 300;

const readId = (value: unknown): string | null =>
  typeof value === 'string' && IdUtils.isValid(ID.uuidToHex(value)) ? ID.uuidToHex(value) : null;

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return json(403, { error: 'Forbidden' });
  const wallet = await readWalletSessionLowercase();
  if (!wallet) return json(401, { error: 'Sign in to find claims.' });
  if (!injectConfig()) return json(503, { error: "Finding claims isn't available right now." });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const url = typeof body?.url === 'string' ? cleanSourceUrl(body.url) : null;
  const pageId = readId(body?.pageId);
  const pageSpaceId = readId(body?.pageSpaceId);
  const sourceId = readId(body?.sourceId);
  if (!url || !isFetchableUrl(url)) return json(400, { error: "This source's link can't be read." });
  if (!pageId || !pageSpaceId || !sourceId) return json(400, { error: 'Missing page or source' });
  const name = typeof body?.sourceName === 'string' ? body.sourceName.trim().slice(0, 300) : '';
  const sourceSpaceId = readId(body?.sourceSpaceId) ?? undefined;
  const sourceName = name || sourceHostname(url);

  return withStore(async store => {
    const input = { wallet, pageId, pageSpaceId, sourceId, sourceName, sourceSpaceId, url };
    const result = await startDraft(store, input, spendClaimDraft(wallet));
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
  });
}

export async function GET(request: Request) {
  const wallet = await readWalletSessionLowercase();
  if (!wallet) return json(401, { error: 'Sign in.' });
  const pageId = readId(new URL(request.url).searchParams.get('pageId'));
  if (!pageId) return json(400, { error: 'Missing page' });

  return withStore(async store => {
    const drafts = await store.list(wallet, pageId);
    // A draft whose runner died (a redeploy, the function budget) moves on when anyone looks at it.
    const current = await Promise.all(
      drafts.map(draft => (draft.status === 'working' ? advanceDraft(store, draft) : draft))
    );
    return json(200, { drafts: current.flatMap(draft => (draft ? [toDraftView(draft)] : [])) });
  });
}
