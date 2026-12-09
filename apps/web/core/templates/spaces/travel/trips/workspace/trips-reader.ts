import 'server-only';

import { geodbCodec, geodbWasm } from '~/core/relay/geodb';

import { TRIP_ITEMS_MAX } from '../trip-model';
import { TRIP_GRAPH } from './trip-graph';
import { GeodbHost, type Proof, encoders, pagesOf } from '~/vendor/geodb-host/host';
import { SPEAKS_READS_AND_SEARCH } from '~/vendor/geodb-host/module';
import { createNodeWebSocket } from '~/vendor/geodb-host/node-socket';
import { type Cell, textOf } from '~/vendor/geoql-state/cell';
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
        trips.push(...(await tripsWithDetails(delta, ticket => session.readBlob({ space: access.branch, ...ticket }))));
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

/** A detached text's ticket: GeoDB answers a text over 2 KiB by reference, read with `ReadBlob`. */
export type DetachedText = { blob: string; byteLength: number; codec: number; flags: number };

/** A details JSON at the place limit is ~45 KB; anything far past it is not ours to fetch. */
const TRIP_DETAILS_MAX_BYTES = 256 * 1024;

/**
 * A page's trips in page order, fetching details that came back detached (past about six places).
 * Exported so the fake reader decodes through it too.
 */
export async function tripsWithDetails(
  delta: Delta,
  readBlob: (ticket: DetachedText) => Promise<Uint8Array>
): Promise<WorkspaceTrip[]> {
  const trips: WorkspaceTrip[] = [];
  for (const id of delta.rootIds) {
    const record = delta.entities.get(id);
    const items = record?.get(signatures.items);
    const details = record?.get(signatures.details);
    const ticket = detachedText(details);
    trips.push({
      id,
      // Names are at most TRIP_NAME_MAX (80) characters, always inline; a detached one reads as none.
      name: scalarText(record?.get(signatures.name)) ?? '',
      itemIds: items?.kind === 'list' ? [...items.ids] : [],
      details: ticket ? new TextDecoder('utf-8', { fatal: true }).decode(await readBlob(ticket)) : scalarText(details),
    });
  }
  return trips;
}

/** One trip's record as a page carries it, keyed by this screen's signatures: for the fake reader. */
export function tripRecord(fields: { name: Cell | null; itemIds: readonly string[]; details: Cell | null }) {
  return new Map<string, Stored>([
    [signatures.name, { kind: 'scalar', cell: fields.name }],
    [signatures.items, { kind: 'list', ids: fields.itemIds }],
    [signatures.details, { kind: 'scalar', cell: fields.details }],
  ]);
}

function scalarText(stored: Stored | undefined): string | null {
  return stored?.kind === 'scalar' ? textOf(stored.cell) : null;
}

/** The ticket of a detached text within the size we fetch; null for anything else. */
function detachedText(stored: Stored | undefined): DetachedText | null {
  const cell = stored?.kind === 'scalar' ? stored.cell : null;
  if (cell?.type !== 'value' || cell.valueType !== 'text' || cell.detached !== true) return null;
  const { blob, byteLength, codec, flags } = cell;
  if (typeof blob !== 'string' || typeof byteLength !== 'number' || byteLength > TRIP_DETAILS_MAX_BYTES) return null;
  if (typeof codec !== 'number' || typeof flags !== 'number') return null;
  return { blob, byteLength, codec, flags };
}
