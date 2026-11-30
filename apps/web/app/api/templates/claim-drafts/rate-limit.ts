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

/**
 * Spends one of the wallet's and one of everyone's, or neither. Throws when the limiter can't answer in
 * production; local dev goes ahead without it.
 */
export const spendClaimDraft =
  (wallet: string): SpendAllowance =>
  async () => {
    const spent: (readonly [Ratelimit, string])[] = [];
    const refund = async () => {
      const results = await Promise.allSettled(spent.splice(0).map(([limit, key]) => limit.limit(key, { rate: -1 })));
      const failed = results.filter(result => result.status === 'rejected').length;
      if (failed > 0) console.error('[claim-drafts] allowance not refunded', failed);
    };
    try {
      // The wallet first, so one wallet past its own limit doesn't use up everyone's.
      for (const [limit, key] of [
        [claimDraftWalletLimit, wallet],
        [claimDraftGlobalLimit, 'all'],
      ] as const) {
        const { success, reset, reason } = await limit.limit(key);
        // Upstash lets a call through when it can't answer in time.
        if (reason === 'timeout') throw new Error('rate limiter timed out');
        if (!success) {
          await refund();
          return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((reset - Date.now()) / 1_000)) };
        }
        spent.push([limit, key]);
      }
      return { ok: true, refund };
    } catch (error) {
      await refund();
      if (process.env.NODE_ENV === 'production') throw error;
      return { ok: true, refund };
    }
  };
