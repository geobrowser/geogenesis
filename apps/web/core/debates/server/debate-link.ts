import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { Effect } from 'effect';

import { uuidToHex } from '~/core/id/normalize';
import { getEntityPage } from '~/core/io/queries';
import type { Entity } from '~/core/types';
import { NavUtils } from '~/core/utils/utils';

import { isGeoChatDebateId } from '../debate-removal';
import { parseDebateTimeParam, withDebateTimecode } from '../debate-timecode';
import { isDebateEntity } from '../is-debate-entity';
import { readDebateVisibility } from './debate-visibility';
import { isVisibleDebate } from './published-debate-path';

// `LOBBY_LINK_VIA`, spelled out: its module brings the analytics client into the proxy.
const LOBBY_VIA = 'lobby';

type LinkedEntity = Pick<Entity, 'name' | 'types' | 'values' | 'spaces'>;

/**
 * The most a version 7 link waits on each source. Rooms, lobbies and one-off calls have random (v4)
 * ids and wait for nothing; debates and call-series rooms are both version 7.
 */
export const DEBATE_LINK_LOOKUP_TIMEOUT_MS = 2_500;

const fetchLinkedEntity = async (entityId: string, signal: AbortSignal): Promise<LinkedEntity | null> =>
  (await Effect.runPromise(getEntityPage(entityId, undefined, signal), { signal }))?.entity ?? null;

/** The published, visible Debate with this id, or null. Throws when the graph fails. */
export async function fetchLinkedDebate(
  entityId: string,
  signal: AbortSignal,
  fetchEntity = fetchLinkedEntity
): Promise<LinkedEntity | null> {
  const entity = await fetchEntity(entityId, signal);
  return isVisibleDebate(entity) ? entity : null;
}

/**
 * Where `/debate/<id>` goes in the debates app, or null to open the room. A debate's id is an old
 * recording share: it opens first in Explore, or on its own page for `fullscreen=true` or a `time` in
 * seconds. Other query parameters are carried over.
 *
 * geo-chat serving the id, or the graph having a Debate there (hidden or removed ones too), makes it
 * a debate. A call-series room is version 7 as well, so an id neither source knows opens the room.
 */
export async function debateLinkPath(
  rawId: string,
  searchParams: URLSearchParams,
  {
    fetchEntity = fetchLinkedEntity,
    readVisibility = readDebateVisibility,
    timeoutMs = DEBATE_LINK_LOOKUP_TIMEOUT_MS,
  }: {
    fetchEntity?: (entityId: string, signal: AbortSignal) => Promise<LinkedEntity | null>;
    readVisibility?: (entityId: string, options: { timeoutMs: number }) => Promise<{ visibility: string }>;
    timeoutMs?: number;
  } = {}
): Promise<string | null> {
  const carried = new URLSearchParams(searchParams);
  for (const key of ['debate', 'fullscreen', 'time']) carried.delete(key);
  const href = (path: string) => (carried.size > 0 ? `${path}?${carried}` : path);

  if (!IdUtils.isValid(rawId)) return href('/explore');
  if (searchParams.get('via') === LOBBY_VIA) return null;
  const id = uuidToHex(rawId);
  if (!isGeoChatDebateId(id)) return null;

  const time = searchParams.get('time');
  const wantsPage = searchParams.get('fullscreen') === 'true' || Boolean(time);
  const graphLookup = new AbortController();
  const graph = fetchEntity(id, AbortSignal.any([graphLookup.signal, AbortSignal.timeout(timeoutMs)])).catch(
    () => null
  );
  const served = await readVisibility(id, { timeoutMs }).then(
    read => read.visibility === 'visible',
    () => false
  );
  const explore = () => {
    carried.set('entry', id);
    return href('/explore');
  };
  if (served && !wantsPage) {
    graphLookup.abort();
    return explore();
  }

  const entity = await graph;
  if (!served && !(entity && isDebateEntity(entity.types))) return null;
  const spaceId = isVisibleDebate(entity) ? entity?.spaces[0] : undefined;
  if (spaceId && wantsPage) {
    const page = href(NavUtils.toEntity(spaceId, id));
    const seconds = parseDebateTimeParam(time);
    return seconds === null ? page : withDebateTimecode(page, seconds);
  }
  return explore();
}
