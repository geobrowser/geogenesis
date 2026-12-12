import { requestCookies } from '~/core/relay/next-cookies';
import { relayRoute, reply } from '~/core/relay/route-kit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `POST {signature}`: Relay verifies the held message's signature; answers `{signedIn: true}`. */
export const POST = relayRoute({
  method: 'POST',
  keys: ['signature'],
  maxBody: 20_000,
  handler: async ({ runtime, body }) => {
    const { jar, geoWallet } = await requestCookies();
    await runtime.sessions.verify(jar, geoWallet, body.signature);
    return reply({ signedIn: true });
  },
});
