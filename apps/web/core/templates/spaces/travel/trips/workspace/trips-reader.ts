import 'server-only';

import { geodbCodec, geodbWasm } from '~/core/relay/geodb';

import { TRIP_ITEMS_MAX } from '../trip-model';
import { TRIP_GRAPH } from './trip-graph';
import { GeodbHost, type Proof, encoders, pagesOf } from '~/vendor/geodb-host/host';
import { SPEAKS_READS_AND_SEARCH } from '~/vendor/geodb-host/module';
import { createNodeWebSocket } from '~/vendor/geodb-host/node-socket';
import { textOf } from '~/vendor/geoql-state/cell';
import { list, scalar } from '~/vendor/geoql-state/fragment';
import { prepare } from '~/vendor/geoql-state/prepare';
import { type Delta, type Stored, readPage } from '~/vendor/geoql-state/reader';
import { readVersions } from '~/vendor/geoql-state/versions';
import { writeDocument } from '~/vendor/geoql-state/writer';

/** One trip as the workspace holds it: its name, its places' ids in order, and the details JSON. */
export type WorkspaceTrip = {
  readonly id: string;
  readonly name: string;
  readonly itemIds: readonly string[];
  readonly details: string | null;
};

/**
 * The trips and the branch's newest sealed version (64 hex digits; null before any). Every trip write
 * is sealed, so it is the `expectedHead` an edit names; GeoDB refuses one whose head moved.
 */
export type WorkspaceReading = { readonly trips: readonly WorkspaceTrip[]; readonly head: string | null };

/** What a read is made under: the workspace's branch and the read grant's proof. */
export type WorkspaceReadAccess = { readonly branch: string; readonly proof: Proof };

/**
 * How the server reads a workspace's trips: today the GeoDB client over WebSocket with a read grant;
 * HTTPS can replace it.
 */
export interface TripsWorkspaceReader {
  readTrips(access: WorkspaceReadAccess): Promise<WorkspaceReading>;
}

/**
 * Trips a page. GeoDB bounds a document's windows along a path to 4,096, and each trip's places are
 * a window of `TRIP_ITEMS_MAX` (128), so 32 trips a page; `TRIPS_READ_PAGES` pages cover `TRIPS_MAX`.
 */
export const TRIPS_READ_FIRST = 32;
const TRIPS_READ_PAGES = 4;

const tripsScreen = prepare({
  name: 'TravelTrips',
  root: {
    name: 'trips',
    field: 'entities',
    args: { type: TRIP_GRAPH.collectionClass, first: TRIPS_READ_FIRST },
    select: {
      name: scalar(TRIP_GRAPH.name),
      // A relation list in position order: `scalarList` reads literals only, never references.
      items: list(
        TRIP_GRAPH.collectionItem,
        { first: TRIP_ITEMS_MAX, position: true },
        { name: scalar(TRIP_GRAPH.name) }
      ),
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

  async readTrips(access: WorkspaceReadAccess): Promise<WorkspaceReading> {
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
      // The head first: a save landing during the read then makes the edit stale and refused, never
      // a write over places this read missed.
      const versions = await session.submit(encoders(codec).listVersions, { space: access.branch, first: 1 });
      const head = readVersions(pagesOf(codec, versions)).rootIds[0] ?? null;
      const trips: WorkspaceTrip[] = [];
      let after: string | null = null;
      let reading: string | null = null;
      for (let page = 0; page < TRIPS_READ_PAGES; page++) {
        const frames = await session.submit(encoders(codec).query, {
          space: access.branch,
          document: tripsDocument,
          first: TRIPS_READ_FIRST,
          after,
          reading,
        });
        const delta = readPage(tripsScreen, pagesOf(codec, frames));
        trips.push(...tripsOf(delta));
        if (delta.cursor === null) break;
        // Later pages read at the first page's reading, so the list is one consistent cut.
        after = delta.cursor;
        reading = delta.reading;
      }
      return { trips, head };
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
            ...(codec.features().errorDecode
              ? { decodeError: (payload: Uint8Array) => codec.decodeError(payload) }
              : {}),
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
  return tripsOf(readPage(tripsScreen, response));
}

function tripsOf(delta: Delta): WorkspaceTrip[] {
  return delta.rootIds.map(id => {
    const record = delta.entities.get(id);
    const name = scalarText(record?.get(signatures.name));
    const items = record?.get(signatures.items);
    const itemIds = items?.kind === 'list' ? [...items.ids] : [];
    return { id, name: name ?? '', itemIds, details: scalarText(record?.get(signatures.details)) };
  });
}

function scalarText(stored: Stored | undefined): string | null {
  return stored?.kind === 'scalar' ? textOf(stored.cell) : null;
}
