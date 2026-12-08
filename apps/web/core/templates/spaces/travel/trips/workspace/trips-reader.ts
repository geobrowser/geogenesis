import { createNodeWebSocket } from '~/vendor/geodb-host/node-socket';
import { GeodbHost, encoders, pagesOf, type Proof } from '~/vendor/geodb-host/host';
import { SPEAKS_READS_AND_SEARCH } from '~/vendor/geodb-host/module';
import { entityIdOf, textOf } from '~/vendor/geoql-state/cell';
import { prepare } from '~/vendor/geoql-state/prepare';
import { scalar, scalarList } from '~/vendor/geoql-state/fragment';
import { readPage, type Stored } from '~/vendor/geoql-state/reader';
import { writeDocument } from '~/vendor/geoql-state/writer';

import { geodbCodec, geodbWasm } from '~/core/relay/geodb';

import { TRIP_ITEMS_MAX } from '../trip-model';
import { TRIP_GRAPH } from './trip-graph';

/** One trip as the workspace holds it: its name, its places' ids in order, and the details JSON. */
export type WorkspaceTrip = {
  readonly id: string;
  readonly name: string;
  readonly itemIds: readonly string[];
  readonly details: string | null;
};

/** What a read is made under: the workspace's branch and the read grant's proof. */
export type WorkspaceReadAccess = { readonly branch: string; readonly proof: Proof };

/**
 * How the server reads a workspace's trips. Today: the GeoDB client over the node's WebSocket
 * with a Relay read grant, as Tables reads. An HTTPS read from Relay can replace it behind this.
 */
export interface TripsWorkspaceReader {
  readTrips(access: WorkspaceReadAccess): Promise<readonly WorkspaceTrip[]>;
}

export const TRIPS_READ_FIRST = 200;

const tripsScreen = prepare({
  name: 'TravelTrips',
  root: {
    name: 'trips',
    field: 'entities',
    args: { type: TRIP_GRAPH.collectionClass, first: TRIPS_READ_FIRST },
    select: {
      name: scalar(TRIP_GRAPH.name),
      items: scalarList(TRIP_GRAPH.collectionItem, TRIP_ITEMS_MAX),
      details: scalar(TRIP_GRAPH.tripDetails),
    },
  },
});
const tripsDocument = writeDocument(tripsScreen);
const signatures = {
  name: tripsScreen.bindings.root.fields.get('name')!.signature,
  items: tripsScreen.bindings.root.fields.get('items')!.signature,
  details: tripsScreen.bindings.root.fields.get('details')!.signature,
};

/** The GeoQL document the reader sends: exported for tests. */
export const TRIPS_DOCUMENT = tripsDocument;

/** Reads over a fresh proved session per call: one handshake, one query, closed after. */
export class GeodbTripsReader implements TripsWorkspaceReader {
  private readonly url: string;
  private readonly nodePin: string;
  private host: Promise<GeodbHost> | null = null;

  constructor(options: { url: string; nodePin: string }) {
    this.url = options.url;
    this.nodePin = options.nodePin;
  }

  async readTrips(access: WorkspaceReadAccess): Promise<readonly WorkspaceTrip[]> {
    const host = await this.hostOnce();
    const codec = await geodbCodec();
    const session = await host.open({
      id: `trips:${access.branch}`,
      url: this.url,
      nodePin: this.nodePin,
      proof: access.proof,
      speaks: SPEAKS_READS_AND_SEARCH,
      reconnect: { attempts: 0, minDelayMs: 1, maxDelayMs: 1 },
    });
    try {
      const frames = await session.submit(encoders(codec).query, {
        space: access.branch,
        document: tripsDocument,
        first: TRIPS_READ_FIRST,
      });
      return tripsFromPage(pagesOf(codec, frames));
    } finally {
      await session.close().catch(() => {});
    }
  }

  private hostOnce(): Promise<GeodbHost> {
    this.host ??= Promise.all([geodbWasm(), geodbCodec()])
      .then(
        ([wasm, codec]) =>
          new GeodbHost({
            wasm,
            codec,
            WebSocket: createNodeWebSocket(),
            commandTimeoutMs: 15_000,
            maxInFlight: 2,
            ...(codec.features().errorDecode ? { decodeError: (payload: Uint8Array) => codec.decodeError(payload) } : {}),
          })
      )
      .catch(error => {
        this.host = null;
        throw error;
      });
    return this.host;
  }
}

/** The trips a page answer holds, in the page's order. Exported for tests. */
export function tripsFromPage(response: unknown): WorkspaceTrip[] {
  const delta = readPage(tripsScreen, response);
  return delta.rootIds.map(id => {
    const record = delta.entities.get(id);
    const name = scalarText(record?.get(signatures.name));
    const items = record?.get(signatures.items);
    const itemIds =
      items?.kind === 'scalarList' ? items.items.map(entityIdOf).filter((ref): ref is string => ref !== null) : [];
    return { id, name: name ?? '', itemIds, details: scalarText(record?.get(signatures.details)) };
  });
}

function scalarText(stored: Stored | undefined): string | null {
  return stored?.kind === 'scalar' ? textOf(stored.cell) : null;
}
