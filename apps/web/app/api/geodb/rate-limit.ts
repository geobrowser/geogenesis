import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

/** Per-IP limit for the uncached POST rows route; GETs are CDN-cached. */
// One retry, as ranking-og: the limiter fails open, so an outage shouldn't stall each POST.
const redis = Redis.fromEnv({ retry: { retries: 1 } });

export const geoDbRowsIpLimit = new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(60, '1 m'),
  analytics: true,
  prefix: 'geodb:rows:ip',
});
