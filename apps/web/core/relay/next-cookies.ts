import { cookies } from 'next/headers';

import { readWalletSessionFrom } from '~/core/auth/server/wallet-session';

import type { CookieJar } from './relay-sessions';

/** This request's cookies as a `CookieJar`, and the Geo account's wallet from its wallet session. */
export async function requestCookies(): Promise<{ jar: CookieJar; geoWallet: string | null }> {
  const store = await cookies();
  const jar: CookieJar = {
    get: name => store.get(name),
    set: (name, value, options) => {
      store.set(name, value, options);
    },
    delete: name => {
      store.delete(name);
    },
  };
  return { jar, geoWallet: readWalletSessionFrom(store)?.address ?? null };
}
