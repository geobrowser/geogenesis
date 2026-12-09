import type { FakeRelay, Statement } from '~/core/relay/testing/fake-relay';

import { TRIP_GRAPH } from '../trip-graph';
import type { TripsCodec } from '../trips-codec';
import { type TripsWorkspaceReader, type WorkspaceTrip, tripFromCard } from '../trips-reader';
import type { EditValue } from '~/vendor/geodb-host/edit';
import type { Cell } from '~/vendor/geoql-state/cell';
import type { CardRow } from '~/vendor/geoql-state/reader';

/** A readable stand-in for the GeoDB codec: edits as JSON, receipts as JSON. */
export const fakeCodec: TripsCodec = {
  encodeEdit: edit => ({ request: Buffer.from(JSON.stringify(edit)), values: new Uint8Array() }),
  encodeSaveBranch: args => Buffer.from(JSON.stringify(args)),
  readReceipt: bytes => JSON.parse(Buffer.from(bytes).toString('utf8')) as { durable: boolean; versionSeq: number },
  refusalName: bytes => Buffer.from(bytes).toString('utf8'),
};

/**
 * Reads trips from the fake Relay's graph as GeoDB answers them: an entity's active statements as
 * card rows, each with its claims, decoded by the real `tripFromCard`. Refuses a grant it did not
 * issue for the branch. Counts reads, and the trips each read touched.
 */
export function fakeReader(relay: FakeRelay): TripsWorkspaceReader & { reads: number; tripsRead: number } {
  const check = (branch: string, token: Uint8Array) => {
    if (!relay.grantBranches(token).includes(branch)) throw new Error('grant does not cover branch');
  };
  const reader = {
    reads: 0,
    tripsRead: 0,
    async readTrips({ branch, proof }: Parameters<TripsWorkspaceReader['readTrips']>[0]) {
      reader.reads += 1;
      check(branch, proof.token);
      const trips: WorkspaceTrip[] = [];
      for (const { id, props } of relay.entitiesOfType(branch, TRIP_GRAPH.collectionClass, TRIP_GRAPH.types)) {
        reader.tripsRead += 1;
        const order = active(props.get(TRIP_GRAPH.collectionItem))
          .sort((a, b) => (a.position ?? '').localeCompare(b.position ?? ''))
          .flatMap(s => (s.value.kind === 'reference' ? [s.value.ref] : []));
        const trip = tripFromCard(id, cardRows(branch, id, props), order);
        if (trip) trips.push(trip);
      }
      return trips;
    },
    async readTrip(
      { branch, proof }: Parameters<TripsWorkspaceReader['readTrip']>[0],
      tripId: string,
      options: { countTrips?: boolean } = {}
    ) {
      reader.reads += 1;
      check(branch, proof.token);
      const held = relay.entityOf(branch, tripId);
      if (held) reader.tripsRead += 1;
      return {
        trip: held ? tripFromCard(tripId, cardRows(branch, tripId, held.props), null) : null,
        head: relay.headOf(branch),
        tripCount: options.countTrips
          ? relay.entitiesOfType(branch, TRIP_GRAPH.collectionClass, TRIP_GRAPH.types).length
          : null,
      };
    },
  };
  return reader;
}

const active = (statements: readonly Statement[] | undefined) => (statements ?? []).filter(s => s.active);

/** An entity's card: a row per active statement, one per claim when it has any (GeoDB's card form). */
function cardRows(branch: string, entity: string, props: Map<string, Statement[]>): CardRow[] {
  const rows: CardRow[] = [];
  for (const [property, statements] of props) {
    for (const held of active(statements)) {
      const base = {
        property,
        value: cellOf(held.value),
        statement: { type: 'statement' as const, space: branch, id: held.statement },
        entity,
        propertyName: null,
        targetName: null,
        count: null,
      };
      const claims = [...held.claims].flatMap(([claimProperty, values]) =>
        active(values).map(claim => ({ property: claimProperty, value: cellOf(claim.value) }))
      );
      if (!claims.length) rows.push({ ...base, claim: null });
      for (const claim of claims) rows.push({ ...base, claim });
    }
  }
  return rows;
}

function cellOf(value: EditValue): Cell {
  if (value.kind === 'text') return { type: 'value', valueType: 'text', value: value.text };
  if (value.kind === 'reference') return { type: 'value', valueType: 'reference', id: value.ref };
  return { type: 'value', valueType: value.kind };
}
