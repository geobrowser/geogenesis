import type { FakeRelay } from '~/core/relay/testing/fake-relay';

import { TRIP_GRAPH } from '../trip-graph';
import type { TripsCodec } from '../trips-codec';
import type { TripsWorkspaceReader, WorkspaceReading } from '../trips-reader';

/** A readable stand-in for the GeoDB codec: edits as JSON, receipts as JSON. */
export const fakeCodec: TripsCodec = {
  encodeEdit: edit => ({ request: Buffer.from(JSON.stringify(edit)), values: new Uint8Array() }),
  encodeSaveBranch: args => Buffer.from(JSON.stringify(args)),
  readReceipt: bytes => JSON.parse(Buffer.from(bytes).toString('utf8')) as { durable: boolean; versionSeq: number },
  refusalName: bytes => Buffer.from(bytes).toString('utf8'),
};

/** Reads trips from the fake Relay's graph, refusing a grant it did not issue for the branch. */
export function fakeReader(relay: FakeRelay): TripsWorkspaceReader & { reads: number } {
  const reader = {
    reads: 0,
    async readTrips({ branch, proof }: Parameters<TripsWorkspaceReader['readTrips']>[0]): Promise<WorkspaceReading> {
      reader.reads += 1;
      if (!relay.grantBranches(proof.token).includes(branch)) throw new Error('grant does not cover branch');
      const trips = relay.entitiesOfType(branch, TRIP_GRAPH.collectionClass, TRIP_GRAPH.types).map(({ id, props }) => {
        const text = (property: string) => {
          const value = props.get(property)?.[0]?.value;
          return value?.kind === 'text' ? value.text : null;
        };
        const items = [...(props.get(TRIP_GRAPH.collectionItem) ?? [])]
          .sort((a, b) => (a.position ?? '').localeCompare(b.position ?? ''))
          .flatMap(s => (s.value.kind === 'reference' ? [s.value.ref] : []));
        return { id, name: text(TRIP_GRAPH.name) ?? '', itemIds: items, details: text(TRIP_GRAPH.tripDetails) };
      });
      return { trips, head: relay.headOf(branch) };
    },
  };
  return reader;
}
