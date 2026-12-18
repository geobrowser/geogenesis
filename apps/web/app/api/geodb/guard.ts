import type { Ratelimit } from '@upstash/ratelimit';

import type { NextRequest } from 'next/server';

import { GEODB_SPACES_COOKIE, geoDbSpacesDefault } from '~/core/templates/geodb-spaces-gate';

import { getClientIp } from '../client-ip';

/**
 * Who the GeoDB proxies serve. `closed` (404) until the deployment default turns on, except for a
 * tester cookie; tester responses must not be CDN-cached, or the edge would serve them to everyone.
 */
export type GeoDbProxyAccess = 'open' | 'tester' | 'closed';

export function geoDbProxyAccess(request: NextRequest): GeoDbProxyAccess {
  if (geoDbSpacesDefault()) return 'open';
  return request.cookies.get(GEODB_SPACES_COOKIE)?.value === '1' ? 'tester' : 'closed';
}

export const TESTER_CACHE_CONTROL = 'private, no-store';

/** Seconds to wait when the caller is over `limiter`, else null. Fails open: public reads, no per-call cost. */
export async function ipRetryAfter(limiter: Pick<Ratelimit, 'limit'>, request: NextRequest): Promise<number | null> {
  try {
    const { success, reset } = await limiter.limit(getClientIp(request));
    return success ? null : Math.max(1, Math.ceil((reset - Date.now()) / 1000));
  } catch (error) {
    console.error('geodb proxy: rate limiter unavailable', error);
    return null;
  }
}
