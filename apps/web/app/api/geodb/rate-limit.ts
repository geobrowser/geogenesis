import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

/**
 * Per-IP limit for the GeoDB proxy's POST rows route. GETs are CDN-cached; POSTs (load more,
 * cursors) reach GeoDB every time, so they are the path to protect. Same setup as
 * `places/rate-limit.ts`: `Redis.fromEnv()` resolves either Upstash env naming.
 */
const redis = Redis.fromEnv();

export const geoDbRowsIpLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(60, '1 m'),
  analytics: true,
  prefix: 'geodb:rows:ip',
});
