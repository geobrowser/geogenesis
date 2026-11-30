import type { ClaimDraft } from '../types';
import { submitDraft } from './runner';
import { type DraftStore, draftId } from './store';

export type StartInput = Pick<
  ClaimDraft,
  'wallet' | 'pageId' | 'pageSpaceId' | 'sourceId' | 'sourceName' | 'sourceSpaceId' | 'url'
>;

export type StartResult =
  | { kind: 'started' | 'existing'; draft: ClaimDraft }
  /** The wallet has an unfinished draft of this source on another page. */
  | { kind: 'elsewhere'; draft: ClaimDraft }
  | { kind: 'limited'; retryAfterSeconds: number }
  | { kind: 'conflict' };

/** `refund` gives the spend back, for when no job ran. */
export type SpendAllowance = () => Promise<
  { ok: true; refund: () => Promise<void> } | { ok: false; retryAfterSeconds: number }
>;

/**
 * Starts an import, or a retry of a failed one. Writing the draft picks the one press that goes on to
 * `spend` and submit; a refused spend takes the draft back.
 */
export async function startDraft(store: DraftStore, input: StartInput, spend: SpendAllowance): Promise<StartResult> {
  const id = draftId(input.wallet, input.pageId, input.url);
  const existing = await store.get(id);
  if (existing && existing.status !== 'failed') return { kind: 'existing', draft: existing };

  const holder = await store.hold({ wallet: input.wallet, url: input.url, id });
  if (holder) return { kind: 'elsewhere', draft: holder };

  const now = Date.now();
  const fresh = { status: 'working' as const, jobId: null, startedAt: now, lastPolledAt: 0, outcomeSeen: false };
  let draft: ClaimDraft | null;
  if (existing) {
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
  if (!draft) return { kind: 'conflict' };
  const { attempt } = draft;

  const takeBack = () =>
    store.update(id, current => {
      if (current.status !== 'working' || current.attempt !== attempt) return null;
      if (!existing) return 'delete';
      return { status: 'failed', error: existing.error, outcomeSeen: existing.outcomeSeen };
    });
  const allowance = await spend().catch(async error => {
    await takeBack();
    throw error;
  });
  if (!allowance.ok) {
    await takeBack();
    return { kind: 'limited', retryAfterSeconds: allowance.retryAfterSeconds };
  }
  const submitted = await submitDraft(store, draft, allowance.refund);
  return submitted ? { kind: 'started', draft: submitted } : { kind: 'conflict' };
}
