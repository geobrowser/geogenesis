import type { InjectType } from '~/core/chat/inject-types';
import { InjectNotStartedError, fetchInjectJob, startInjectJob } from '~/core/chat/server/inject-client';

import { extractClaims } from '../extract-claims';
import type { ClaimDraft } from '../types';
import type { DraftStore } from './store';

const POLL_INTERVAL_MS = 6_000;
/** Jobs take about 170 s. Past this a draft fails rather than spinning. */
export const JOB_DEADLINE_MS = 12 * 60_000;
/** A poll younger than this is not repeated by another reader. */
export const MIN_POLL_GAP_MS = 5_000;
/** A submit with no job id after this died mid-request. It is not resubmitted: the job may be running. */
export const SUBMIT_TIMEOUT_MS = 60_000;
/** How long `after()` drives a job. Routes have a 300 s budget; a read or the sweep takes over past this. */
const DRIVE_MS = 270_000;

export const ERRORS = {
  start: "We couldn't start reading this source.",
  failed: "We couldn't read this source.",
  slow: 'This took too long.',
} as const;

/** The import pipeline for a link, by host. Unknown hosts are news, as the chat's classifier leans. */
export function injectTypeForUrl(url: string): InjectType {
  const { hostname, pathname } = new URL(url);
  const host = hostname.toLowerCase().replace(/^(www|mobile|m|old)\./, '');
  if (host === 'x.com' || host === 'twitter.com') return 'tweet';
  const posts = ['reddit.com', 'redd.it', 'substack.com', 'medium.com', 'mirror.xyz', 'paragraph.xyz', 'ghost.io'];
  if (posts.some(domain => host === domain || host.endsWith(`.${domain}`))) return 'post';
  if (host === 'wikipedia.org' || host.endsWith('.wikipedia.org')) return 'post';
  if (host === 'anthropic.com' && /^\/(engineering|research)(\/|$)/.test(pathname)) return 'post';
  if (host === 'openai.com' && /^\/(index|blog|research)(\/|$)/.test(pathname)) return 'post';
  return 'news-story-single';
}

const hostOf = (draft: ClaimDraft) => new URL(draft.url).hostname;

/** Settles a working draft, unless it was retried, settled or dismissed in the meantime. */
function settle(store: DraftStore, { id, attempt }: ClaimDraft, changes: Partial<ClaimDraft>) {
  return store.update(id, draft => (draft.status === 'working' && draft.attempt === attempt ? changes : null));
}

const fail = async (store: DraftStore, draft: ClaimDraft, error: string) =>
  (await settle(store, draft, { status: 'failed', error })).draft;

/**
 * Submits a new attempt's job. Only the request that created the attempt calls this, so it runs once.
 * `refund` is for a submit that certainly started no job: one that timed out may have.
 */
export async function submitDraft(
  store: DraftStore,
  draft: ClaimDraft,
  refund: () => Promise<void>
): Promise<ClaimDraft | null> {
  let jobId: string;
  try {
    jobId = await startInjectJob(draft.url, injectTypeForUrl(draft.url));
  } catch (error) {
    // The host only: a link can carry private query parameters.
    console.error('[claim-drafts] job not started', hostOf(draft), (error as Error)?.message);
    if (error instanceof InjectNotStartedError) await refund();
    return fail(store, draft, ERRORS.start);
  }
  return (await settle(store, draft, { jobId, lastPolledAt: Date.now() })).draft;
}

/** Moves a working draft one step: at most one poll. Safe to run concurrently. */
export async function advanceDraft(store: DraftStore, draft: ClaimDraft): Promise<ClaimDraft | null> {
  if (draft.status !== 'working') return draft;
  const now = Date.now();
  const age = now - draft.startedAt;
  if (!draft.jobId) return age > SUBMIT_TIMEOUT_MS ? fail(store, draft, ERRORS.start) : draft;

  // One poll at a time, whoever wrote `lastPolledAt` first. Past the deadline it is the last one.
  const claimed = await store.update(draft.id, current =>
    current.status === 'working' && current.attempt === draft.attempt && now - current.lastPolledAt >= MIN_POLL_GAP_MS
      ? { lastPolledAt: now }
      : null
  );
  if (!claimed.changed || !claimed.draft) return claimed.draft;
  const polled = claimed.draft;
  const late = age > JOB_DEADLINE_MS;

  let result: Awaited<ReturnType<typeof fetchInjectJob>>;
  try {
    result = await fetchInjectJob(draft.jobId);
  } catch (error) {
    console.warn('[claim-drafts] poll failed', hostOf(draft), (error as Error)?.message);
    return late ? fail(store, polled, ERRORS.slow) : polled;
  }
  switch (result.status) {
    case 'pending':
      return late ? fail(store, polled, ERRORS.slow) : polled;
    case 'not_found':
    case 'failed':
      console.warn('[claim-drafts] job failed', hostOf(draft), result.status === 'failed' ? result.error : 'not found');
      return fail(store, polled, ERRORS.failed);
    case 'completed': {
      let claims: ClaimDraft['claims'];
      try {
        claims = extractClaims(result.ops, polled);
      } catch (error) {
        console.error('[claim-drafts] claims not read', hostOf(draft), error);
        return fail(store, polled, ERRORS.failed);
      }
      return (await settle(store, polled, { status: 'ready', claims })).draft;
    }
  }
}

/** Drives a draft until it settles or the budget runs out. Run from `after()`, so it outlives the tab. */
export async function driveDraft(
  store: DraftStore,
  id: string,
  { sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)), budgetMs = DRIVE_MS } = {}
): Promise<void> {
  const stopAt = Date.now() + budgetMs;
  while (Date.now() + POLL_INTERVAL_MS < stopAt) {
    await sleep(POLL_INTERVAL_MS);
    const draft = await store.get(id);
    if (draft?.status !== 'working') return;
    const next = await advanceDraft(store, draft);
    if (next?.status !== 'working') return;
  }
}
