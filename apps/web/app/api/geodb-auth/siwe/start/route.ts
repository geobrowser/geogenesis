import { requestCookies } from '~/core/relay/next-cookies';
import { relayRoute, reply } from '~/core/relay/route-kit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `POST {address, chainId}`: Relay's SIWE message for the Geo account's own wallet to sign, `{message, expiresAt}`. */
export const POST = relayRoute({
  method: 'POST',
  keys: ['address', 'chainId'],
  handler: async ({ runtime, body }) => {
    const { jar, geoWallet } = await requestCookies();
    return reply(await runtime.sessions.start(jar, geoWallet, body.address, body.chainId));
  },
});
