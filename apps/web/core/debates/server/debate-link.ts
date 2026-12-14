import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import { Effect } from 'effect';

import { uuidToHex } from '~/core/id/normalize';
import { getEntityPage } from '~/core/io/queries';
import type { Entity } from '~/core/types';
import { NavUtils } from '~/core/utils/utils';

import { parseDebateTimeParam, withDebateTimecode } from '../debate-timecode';
import { isVisibleDebate } from './published-debate-path';

// `LOBBY_LINK_VIA`, spelled out: its module brings the analytics client into the proxy.
const LOBBY_VIA = 'lobby';

type LinkedEntity = Pick<Entity, 'name' | 'types' | 'values' | 'spaces'>;

/**
 * The most a room's link waits to learn it isn't a published debate. Past this the room opens, and an
 * id geo-chat has no room for goes on to Explore from there.
 */
export const DEBATE_LINK_LOOKUP_TIMEOUT_MS = 800;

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
 * Where `/debate/<id>` goes in the debates app, or null to open the room. A published Debate is an old
 * recording share: it opens first in Explore, or on its own page for `fullscreen=true` or a `time` in seconds.
 * Other query parameters are carried over.
 */
export async function debateLinkPath(
  rawId: string,
  searchParams: URLSearchParams,
  {
    fetchEntity = fetchLinkedEntity,
    timeoutMs = DEBATE_LINK_LOOKUP_TIMEOUT_MS,
  }: {
    fetchEntity?: (entityId: string, signal: AbortSignal) => Promise<LinkedEntity | null>;
    timeoutMs?: number;
  } = {}
): Promise<string | null> {
  const carried = new URLSearchParams(searchParams);
  for (const key of ['debate', 'fullscreen', 'time']) carried.delete(key);
  const href = (path: string) => (carried.size > 0 ? `${path}?${carried}` : path);

  if (!IdUtils.isValid(rawId)) return href('/explore');
  if (searchParams.get('via') === LOBBY_VIA) return null;

  const id = uuidToHex(rawId);
  let entity: LinkedEntity | null;
  try {
    entity = await fetchLinkedDebate(id, AbortSignal.timeout(timeoutMs), fetchEntity);
  } catch {
    return null;
  }
  if (!entity) return null;

  const time = searchParams.get('time');
  const spaceId = entity.spaces[0];
  if (spaceId && (searchParams.get('fullscreen') === 'true' || time)) {
    const page = href(NavUtils.toEntity(spaceId, id));
    const seconds = parseDebateTimeParam(time);
    return seconds === null ? page : withDebateTimecode(page, seconds);
  }
  carried.set('entry', id);
  return href('/explore');
}
