import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

import type { SpendAllowance } from '~/core/templates/find-claims/server/start';

const redis = Redis.fromEnv();

/** Every start and retry is a paid import. */
export const CLAIM_DRAFTS_PER_WALLET_PER_DAY = 10;
export const CLAIM_DRAFTS_PER_DAY = 200;

export const claimDraftWalletLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(CLAIM_DRAFTS_PER_WALLET_PER_DAY, '24 h'),
  analytics: true,
  prefix: 'claim-drafts:wallet',
});

export const claimDraftGlobalLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(CLAIM_DRAFTS_PER_DAY, '24 h'),
  analytics: true,
  prefix: 'claim-drafts:global',
});

/** Throws when the limiter can't answer in production; local dev goes ahead without it. */
export const spendClaimDraft =
  (wallet: string): SpendAllowance =>
  async () => {
    try {
      // The wallet first, so one wallet past its own limit doesn't use up everyone's.
      for (const [limit, key] of [
        [claimDraftWalletLimit, wallet],
        [claimDraftGlobalLimit, 'all'],
      ] as const) {
        const { success, reset } = await limit.limit(key);
        if (!success) return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((reset - Date.now()) / 1_000)) };
      }
      return { ok: true };
    } catch (error) {
      if (process.env.NODE_ENV === 'production') throw error;
      return { ok: true };
    }
  };
