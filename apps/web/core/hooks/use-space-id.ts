import { useParams } from 'next/navigation';

import { usePathSegments } from '~/core/hooks/use-path-segments';

import { ROOT_SPACE } from '../constants';
import { pendingPersonalSpaceId } from '../state/pending-personal-space';

/**
 * The space and entity a `/space/<id>/<entityId>` page is showing, read from the address rather
 * than the route params. A full-screen debate queue (GEO-3973) rewrites the address with
 * `history.replaceState` as it steps to a debate in another space; Next keeps `usePathname` in step
 * with that but leaves `useParams` on the debate the page opened at, so chrome reading the params
 * (the top bar's space, the left nav's highlighted space) would stay on the first debate's space.
 * Off those pages, and whenever the two agree, this is the route params.
 */
export function useRouteSpaceAndEntity(): { spaceId: string | undefined; entityId: string | undefined } {
  const params = useParams();
  const segments = usePathSegments();

  if (segments[0] === 'space' && segments[1] && segments[1] !== 'pending') {
    return { spaceId: segments[1], entityId: params?.['entityId'] ? segments[2] : undefined };
  }
  return {
    spaceId: params?.['id'] as string | undefined,
    entityId: params?.['entityId'] as string | undefined,
  };
}

export const useSpaceId = () => {
  const segment = usePathSegments();
  const { spaceId } = useRouteSpaceAndEntity();

  if (segment[0] === 'root') {
    return ROOT_SPACE;
  }

  // Optimistic personal space route /space/pending/<topicId> has no `id` param;
  // resolve it to the `pending:` sentinel so access-control and the edit toggle work.
  if (segment[0] === 'space' && segment[1] === 'pending' && segment[2]) {
    return pendingPersonalSpaceId(segment[2]);
  }

  return spaceId;
};
