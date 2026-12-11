import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// One retry, as ranking-og: the limiters fail open, so an outage shouldn't stall each request.
const redis = Redis.fromEnv({ retry: { retries: 1 } });

/** Per-IP limit for the uncached POST rows route; GETs are CDN-cached. */
export const geoDbRowsIpLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(60, '1 m'),
  analytics: true,
  prefix: 'geodb:rows:ip',
});

/** Per-IP limit for image proxy cache misses; a gallery page can miss on 100+ images at once. */
export const geoDbImageIpLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(600, '1 m'),
  analytics: true,
  prefix: 'geodb:image:ip',
});
