import type { ClaimDraft } from '../types';
import { submitDraft } from './runner';
import { type DraftStore, draftId } from './store';

export type StartInput = Pick<ClaimDraft, 'wallet' | 'pageId' | 'pageSpaceId' | 'sourceId' | 'sourceName' | 'url'>;

export type StartResult =
  | { kind: 'started' | 'existing'; draft: ClaimDraft }
  /** The wallet has an unfinished draft of this source on another page. */
  | { kind: 'elsewhere'; draft: ClaimDraft }
  | { kind: 'limited'; retryAfterSeconds: number }
  | { kind: 'conflict' };

export type SpendAllowance = () => Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }>;

/**
 * Starts an import, or a retry of a failed one. Every check that can turn it away for free runs before
 * `spend`, which counts against the limits, and the job is submitted only after that.
 */
export async function startDraft(store: DraftStore, input: StartInput, spend: SpendAllowance): Promise<StartResult> {
  const id = draftId(input.wallet, input.pageId, input.url);
  const existing = await store.get(id);
  if (existing && existing.status !== 'failed') return { kind: 'existing', draft: existing };

  const hold = { wallet: input.wallet, url: input.url, id };
  const holder = await store.hold(hold);
  if (holder) return { kind: 'elsewhere', draft: holder };

  const allowance = await spend().catch(async error => {
    await store.unhold(hold);
    throw error;
  });
  if (!allowance.ok) {
    await store.unhold(hold);
    return { kind: 'limited', retryAfterSeconds: allowance.retryAfterSeconds };
  }

  const now = Date.now();
  const fresh = { status: 'working' as const, jobId: null, startedAt: now, lastPolledAt: 0, outcomeSeen: false };
  let draft: ClaimDraft | null;
  if (existing) {
    // Only one of two retries pressed together moves the failed draft on, so only one submits a job.
    const retried = await store.update(id, current =>
      current.status === 'failed' ? { ...fresh, error: undefined, claims: [], attempt: current.attempt + 1 } : null
    );
    draft = retried.draft;
    if (!retried.changed) return draft ? { kind: 'existing', draft } : { kind: 'conflict' };
  } else {
    draft = { ...input, ...fresh, id, revision: 0, attempt: 1, claims: [] };
    if (!(await store.create(draft))) {
      const other = await store.get(id);
      return other ? { kind: 'existing', draft: other } : { kind: 'conflict' };
    }
  }
  const submitted = draft && (await submitDraft(store, draft));
  return submitted ? { kind: 'started', draft: submitted } : { kind: 'conflict' };
}
