'use client';

import { useSpaceType } from './use-space-type';

/**
 * Whether a space is someone's personal space. `undefined` until known. Reads the batched,
 * session-long space type lookup, so a feed's cards share one request.
 *
 * A lookup that has failed for good answers `false`, as a space the lookup did not find does: nearly
 * every card is in a shared space, and a host that waits for an answer before drawing its offer (the
 * Explore card header's Join pill, GEO-3963) would otherwise wait forever.
 */
export function useIsPersonalSpace(spaceId: string, { enabled = true }: { enabled?: boolean } = {}) {
  const { data, isError } = useSpaceType(spaceId, { enabled });
  if (data !== undefined) return data === 'PERSONAL';
  return isError ? false : undefined;
}
