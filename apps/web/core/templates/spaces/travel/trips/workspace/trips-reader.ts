import 'server-only';

import { geodbCodec, geodbWasm } from '~/core/relay/geodb';

import { TRIP_ITEMS_MAX } from '../trip-model';
import { TRIP_GRAPH } from './trip-graph';
import { GeodbHost, type Proof, encoders, pagesOf } from '~/vendor/geodb-host/host';
import { SPEAKS_READS_AND_SEARCH } from '~/vendor/geodb-host/module';
import { createNodeWebSocket } from '~/vendor/geodb-host/node-socket';
import { textOf } from '~/vendor/geoql-state/cell';
import { list, scalar } from '~/vendor/geoql-state/fragment';
import { type AnyPrepared, CARD_SIGNATURE, MAX_CARD_IDS, prepare } from '~/vendor/geoql-state/prepare';
import { type CardRow, type Delta, propertyIdOf, readPage } from '~/vendor/geoql-state/reader';
import { readVersions } from '~/vendor/geoql-state/versions';
import { writeDocument } from '~/vendor/geoql-state/writer';

/** One place of a trip: its public entity, the Collection Item statements naming it, and its snapshot. */
export type WorkspacePlace = {
  readonly id: string;
  readonly statements: readonly string[];
  readonly snapshot: string | null;
};

/** One trip as the workspace holds it: its name, creation time and places in order. */
export type WorkspaceTrip = {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string | null;
  readonly places: readonly WorkspacePlace[];
};

/**
 * What a change reads: the one trip (null when there is none), the branch's newest sealed version
 * (64 hex digits; null before any) and, when asked, how many trips there are. Every trip write is
 * sealed, so the head is the `expectedHead` an edit names; GeoDB refuses one whose head moved.
 */
export type TripReading = {
  readonly trip: WorkspaceTrip | null;
  readonly head: string | null;
  readonly tripCount: number | null;
};

/** What a read is made under: the workspace's branch and the read grant's proof. */
export type WorkspaceReadAccess = { readonly branch: string; readonly proof: Proof };

/**
 * How the server reads a workspace's trips: today the GeoDB client over WebSocket with a read grant;
 * HTTPS can replace it.
 */
export interface TripsWorkspaceReader {
  /** Every trip, places in position order. */
  readTrips(access: WorkspaceReadAccess): Promise<readonly WorkspaceTrip[]>;
  /** One trip and the head, for a change; `countTrips` also counts the trips (a create's cap). */
  readTrip(access: WorkspaceReadAccess, tripId: string, options?: { countTrips?: boolean }): Promise<TripReading>;
}

/**
 * Trips a page. GeoDB bounds a document's windows along a path to 4,096, and each trip's places are
 * a window of `TRIP_ITEMS_MAX` (128), so 32 trips a page; `TRIPS_READ_PAGES` pages cover `TRIPS_MAX`.
 */
export const TRIPS_READ_FIRST = 32;
const TRIPS_READ_PAGES = 4;
/** Card rows a page: a trip's card is a row per statement (a place's with its snapshot claim beside it). */
const CARD_ROWS_FIRST = 512;

const tripsScreen = prepare({
  name: 'TravelTrips',
  root: {
    name: 'trips',
    field: 'entities',
    args: { type: TRIP_GRAPH.collectionClass, first: TRIPS_READ_FIRST },
    select: {
      // A relation list in position order: `scalarList` reads literals only, never references.
      items: list(
        TRIP_GRAPH.collectionItem,
        { first: TRIP_ITEMS_MAX, position: true },
        { name: scalar(TRIP_GRAPH.name) }
      ),
    },
  },
});
const tripsDocument = writeDocument(tripsScreen);
const itemsSignature = tripsScreen.bindings.root.fields.get('items')!.signature;

/** The GeoQL document the reader sends: exported for tests. */
export const TRIPS_DOCUMENT = tripsDocument;

/** Batch cards (up to 32 ids, literal) with each statement's claims beside it. */
function cardsScreen(ids: readonly string[]) {
  return prepare({
    name: 'TravelTripCards',
    root: { field: 'entity', args: { ids: [...ids], claims: true }, select: {} },
  });
}

/** Reads over a fresh proved session per call: one handshake, the queries, closed after. */
export class GeodbTripsReader implements TripsWorkspaceReader {
  private readonly url: string;
  private readonly nodePin: string;
  private host: Promise<GeodbHost> | null = null;

  constructor(options: { url: string; nodePin: string }) {
    this.url = options.url;
    this.nodePin = options.nodePin;
  }

  readTrips(access: WorkspaceReadAccess): Promise<readonly WorkspaceTrip[]> {
    return this.withSession(access, async query => {
      const order = new Map<string, readonly string[]>();
      let after: string | null = null;
      let reading: string | null = null;
      for (let page = 0; page < TRIPS_READ_PAGES; page++) {
        const delta = await query(tripsScreen, tripsDocument, TRIPS_READ_FIRST, after, reading);
        for (const id of delta.rootIds) {
          const items = delta.entities.get(id)?.get(itemsSignature);
          order.set(id, items?.kind === 'list' ? items.ids : []);
        }
        reading = delta.reading;
        if (delta.cursor === null) break;
        // Later pages read at the first page's reading, so the list is one consistent cut.
        after = delta.cursor;
      }
      const cards = await readCards(query, [...order.keys()], reading);
      return [...order].flatMap(([id, ids]) => {
        const trip = tripFromCard(id, cards.get(id) ?? [], ids);
        return trip ? [trip] : [];
      });
    });
  }

  readTrip(access: WorkspaceReadAccess, tripId: string, options: { countTrips?: boolean } = {}): Promise<TripReading> {
    return this.withSession(access, async (query, head) => {
      // The head first: a save landing during the read then makes the edit stale and refused.
      const at = await head();
      const cards = await readCards(query, [tripId], null);
      let tripCount: number | null = null;
      if (options.countTrips) {
        tripCount = 0;
        let after: string | null = null;
        let reading: string | null = null;
        for (let page = 0; page < TRIPS_READ_PAGES; page++) {
          const delta = await query(tripsScreen, tripsDocument, TRIPS_READ_FIRST, after, reading);
          tripCount += delta.rootIds.length;
          if (delta.cursor === null) break;
          after = delta.cursor;
          reading = delta.reading;
        }
      }
      return { trip: tripFromCard(tripId, cards.get(tripId) ?? [], null), head: at, tripCount };
    });
  }

  private async withSession<T>(
    access: WorkspaceReadAccess,
    work: (query: Query, head: () => Promise<string | null>) => Promise<T>
  ): Promise<T> {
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
      const query: Query = async (screen, document, first, after, reading) =>
        readPage(
          screen,
          pagesOf(
            codec,
            await session.submit(encoders(codec).query, { space: access.branch, document, first, after, reading })
          )
        );
      const head = async () =>
        readVersions(
          pagesOf(codec, await session.submit(encoders(codec).listVersions, { space: access.branch, first: 1 }))
        ).rootIds[0] ?? null;
      return await work(query, head);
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

type Screen = AnyPrepared;
type Query = (
  screen: Screen,
  document: string,
  first: number,
  after: string | null,
  reading: string | null
) => Promise<Delta>;

/** Each trip's card rows, 32 trips a batch, every page of each. */
async function readCards(query: Query, ids: readonly string[], reading: string | null) {
  const cards = new Map<string, CardRow[]>();
  for (let at = 0; at < ids.length; at += MAX_CARD_IDS) {
    const screen = cardsScreen(ids.slice(at, at + MAX_CARD_IDS));
    const document = writeDocument(screen);
    let after: string | null = null;
    for (;;) {
      const delta = await query(screen, document, CARD_ROWS_FIRST, after, reading);
      for (const [id, record] of delta.entities) {
        const card = record.get(CARD_SIGNATURE);
        if (card?.kind === 'card') cards.set(id, [...(cards.get(id) ?? []), ...card.rows]);
      }
      if (delta.cursor === null) break;
      after = delta.cursor;
      reading = delta.reading;
    }
  }
  return cards;
}

/**
 * A trip from its card rows; null unless the card says it is a trip. `order` is the places' position
 * order (from the list read); without it they come in the card's order. A place two devices added at
 * once has two statements: it shows once, and a removal retracts both.
 */
export function tripFromCard(
  id: string,
  rows: readonly CardRow[],
  order: readonly string[] | null
): WorkspaceTrip | null {
  let isTrip = false;
  let name = '';
  let createdAt: string | null = null;
  const places = new Map<string, { statements: string[]; snapshot: string | null }>();
  for (const row of rows) {
    if (row.entity !== id) continue;
    if (row.property === TRIP_GRAPH.types) isTrip ||= propertyIdOf(row.value) === TRIP_GRAPH.collectionClass;
    else if (row.property === TRIP_GRAPH.name) name = textOf(row.value) ?? name;
    else if (row.property === TRIP_GRAPH.tripCreatedAt) createdAt = textOf(row.value) ?? createdAt;
    else if (row.property === TRIP_GRAPH.collectionItem) {
      const place = propertyIdOf(row.value);
      const statement = row.statement?.id;
      if (!place || !statement) continue;
      const held = places.get(place) ?? { statements: [], snapshot: null };
      if (!held.statements.includes(statement)) held.statements.push(statement);
      if (row.claim?.property === TRIP_GRAPH.tripPlace) held.snapshot ??= textOf(row.claim.value);
      places.set(place, held);
    }
  }
  if (!isTrip) return null;
  const ids = order ? [...new Set(order)].filter(place => places.has(place)) : [...places.keys()];
  return { id, name, createdAt, places: ids.map(place => ({ id: place, ...places.get(place)! })) };
}
