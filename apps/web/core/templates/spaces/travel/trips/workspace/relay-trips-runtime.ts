import 'server-only';

import type { CookieJar } from '~/core/relay/relay-sessions';
import type { RelayRuntime } from '~/core/relay/runtime';

import { RelayTripsRepository } from './relay-trips-repository';
import { geodbTripsCodec } from './trips-codec';
import { GeodbTripsReader, type TripsWorkspaceReader } from './trips-reader';

let reader: { key: string; reader: TripsWorkspaceReader } | null = null;

function readerFor(runtime: RelayRuntime): TripsWorkspaceReader {
  const key = `${runtime.config.geodb.url}|${runtime.config.geodb.nodePin}`;
  if (reader?.key !== key) reader = { key, reader: new GeodbTripsReader(runtime.config.geodb) };
  return reader.reader;
}

/** The signed-in person's trips repository for this request; throws `RelayAuthError` when there is no session. */
export async function relayTripsFor(runtime: RelayRuntime, jar: CookieJar, geoWallet: string | null) {
  const session = await runtime.sessions.session(jar, geoWallet);
  return new RelayTripsRepository({
    client: runtime.client,
    access: await runtime.access(session),
    reader: readerFor(runtime),
    codec: await geodbTripsCodec(),
    session,
    rememberWorkspace: workspace => runtime.sessions.rememberWorkspace(jar, session, workspace),
    signedOut: () => runtime.sessions.endSession(jar, session.value.account, 'refused'),
  });
}
