import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();

/** Each call is a server-side fetch of a caller-chosen page, so it is limited per caller. */
export const sourcePreviewIpLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(60, '10 m'),
  analytics: true,
  prefix: 'source-preview:ip',
});
