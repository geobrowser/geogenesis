import { requestCookies } from '~/core/relay/next-cookies';
import { relayRoute, reply } from '~/core/relay/route-kit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** `POST`: clears the Relay session, then revokes it at Relay; `{signedOut: true, revoked}`. */
export const POST = relayRoute({
  method: 'POST',
  whenOff: () => reply({ signedOut: true, revoked: true }),
  handler: async ({ runtime }) => {
    const { jar } = await requestCookies();
    const { revoked } = await runtime.sessions.signOut(jar);
    return reply({ signedOut: true, revoked });
  },
});
