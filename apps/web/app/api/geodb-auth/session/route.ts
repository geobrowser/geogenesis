import { requestCookies } from '~/core/relay/next-cookies';
import { relayRoute, reply } from '~/core/relay/route-kit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `GET`: `{enabled, signedIn, chains}`. `enabled` is false while Relay is not configured. */
export const GET = relayRoute({
  method: 'GET',
  whenOff: () => reply({ enabled: false, signedIn: false, chains: [] }),
  handler: async ({ runtime }) => {
    const { jar, geoWallet } = await requestCookies();
    const { signedIn } = await runtime.sessions.status(jar, geoWallet);
    return reply({ enabled: true, signedIn, chains: runtime.config.siweChains });
  },
});
