import { requestCookies } from '~/core/relay/next-cookies';
import { relayRoute, reply } from '~/core/relay/route-kit';
import { relayTripsFor } from '~/core/templates/spaces/travel/trips/workspace/relay-trips-runtime';
import {
  TRIPS_BODY_KEYS,
  listTrips,
  runTripsOperation,
} from '~/core/templates/spaces/travel/trips/workspace/trips-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `GET`: the signed-in person's trips, `{trips}`. 404 while Relay is off; 401 without a Relay session. */
export const GET = relayRoute({
  method: 'GET',
  handler: async ({ runtime }) => {
    const { jar, geoWallet } = await requestCookies();
    const { status, body } = await listTrips(await relayTripsFor(runtime, jar, geoWallet));
    return reply(body, status);
  },
});

/** `POST {op, tripId, name?, item?, itemId?}`: one trip change (see `trips-api.ts`). */
export const POST = relayRoute({
  method: 'POST',
  keys: TRIPS_BODY_KEYS,
  // One place at most, every text at its longest (~4 KB).
  maxBody: 8 * 1024,
  handler: async ({ runtime, body }) => {
    const { jar, geoWallet } = await requestCookies();
    const { status, body: answer } = await runTripsOperation(await relayTripsFor(runtime, jar, geoWallet), body);
    return reply(answer, status);
  },
});
