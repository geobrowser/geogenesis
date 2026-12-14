import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { Effect } from 'effect';
import { notFound, redirect } from 'next/navigation';

import { isDebateEntity } from '~/core/debates/is-debate-entity';
import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { uuidToHex } from '~/core/id/normalize';
import { getEntityPage } from '~/core/io/queries';
import { isHiddenEntity } from '~/core/moderation/hidden';

import { DebateRoomPageClient } from './room-page-client';

interface Props {
  params: Promise<{ roomId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * A debate room (GEO-2941). Access is decided client-side — geo-chat authenticates with a Privy
 * token the server cannot see — so `notFound` covers only a roomId that is not an id.
 */
export default async function DebateRoomPage({ params, searchParams }: Props) {
  const { roomId } = await params;
  if (!IdUtils.isValid(roomId)) notFound();

  const query = await searchParams;
  // The previous debates deployment shared recordings at /debate/:id. Genesis uses the same
  // shape for live rooms. Published Debate entities identify the old shares; room/lobby IDs do
  // not. Explicit lobby invitations skip this lookup, and a graph outage cannot block a room.
  if (IS_DEBATES_APP && query.via !== 'lobby') {
    const signal = AbortSignal.timeout(2_500);
    const result = await Effect.runPromise(getEntityPage(uuidToHex(roomId), undefined, signal), { signal }).catch(
      () => null
    );
    if (result?.entity && isDebateEntity(result.entity.types) && !isHiddenEntity(result.entity)) {
      const carried = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) carried.append(key, item);
      }
      carried.set('entry', uuidToHex(roomId));
      redirect(`/explore?${carried}`);
    }
  }

  return <DebateRoomPageClient roomId={roomId} />;
}
