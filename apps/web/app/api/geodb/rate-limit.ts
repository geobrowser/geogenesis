import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

/** Per-IP limit for the uncached POST rows route; GETs are CDN-cached. */
const redis = Redis.fromEnv();

export const geoDbRowsIpLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(60, '1 m'),
  analytics: true,
  prefix: 'geodb:rows:ip',
});
