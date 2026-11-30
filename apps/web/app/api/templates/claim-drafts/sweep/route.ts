import { advanceDraft } from '~/core/templates/find-claims/server/runner';
import { claimDraftStore } from '~/core/templates/find-claims/server/store';

import { json } from '../shared';

export const runtime = 'nodejs';
export const maxDuration = 60;

const DRAFTS_PER_RUN = 25;

/** Cron: finishes drafts whose `after()` run ended before the job did, with nobody on the page to poll them. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const store = claimDraftStore();
  const working = await store.listWorking(DRAFTS_PER_RUN);
  const results = await Promise.allSettled(working.map(draft => advanceDraft(store, draft)));
  const failed = results.filter(result => result.status === 'rejected').length;
  if (failed > 0) console.error('[claim-drafts] sweep could not advance drafts', failed);
  return json(200, { ok: failed === 0, advanced: results.length - failed });
}
