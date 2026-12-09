import { createHash } from 'node:crypto';

import type { FakeRelay } from '~/core/relay/testing/fake-relay';

import { TRIP_GRAPH } from '../trip-graph';
import type { TripsCodec } from '../trips-codec';
import { type TripsWorkspaceReader, type WorkspaceReading, tripRecord, tripsWithDetails } from '../trips-reader';
import type { Cell } from '~/vendor/geoql-state/cell';
import type { Delta, EntityRecord } from '~/vendor/geoql-state/reader';

/** A readable stand-in for the GeoDB codec: edits as JSON, receipts as JSON. */
export const fakeCodec: TripsCodec = {
  encodeEdit: edit => ({ request: Buffer.from(JSON.stringify(edit)), values: new Uint8Array() }),
  encodeSaveBranch: args => Buffer.from(JSON.stringify(args)),
  readReceipt: bytes => JSON.parse(Buffer.from(bytes).toString('utf8')) as { durable: boolean; versionSeq: number },
  refusalName: bytes => Buffer.from(bytes).toString('utf8'),
};

/** GeoDB answers a text over this many bytes as a detached cell, fetched with `ReadBlob`. */
export const DETACH_TEXT_BYTES = 2048;

/**
 * Reads trips from the fake Relay's graph as GeoDB pages them, refusing a grant it did not issue for
 * the branch. Long texts come back detached and are fetched through the real decode path.
 */
export function fakeReader(relay: FakeRelay): TripsWorkspaceReader & { reads: number; blobReads: number } {
  const blobs = new Map<string, Uint8Array>();
  const cell = (text: string | null): Cell | null => {
    if (text === null) return null;
    const bytes = new TextEncoder().encode(text);
    if (bytes.length <= DETACH_TEXT_BYTES) return { type: 'value', valueType: 'text', value: text };
    const blob = createHash('sha256').update(bytes).digest('hex');
    blobs.set(blob, bytes);
    return { type: 'value', valueType: 'text', detached: true, blob, byteLength: bytes.length, codec: 0, flags: 0 };
  };
  const reader = {
    reads: 0,
    blobReads: 0,
    async readTrips({ branch, proof }: Parameters<TripsWorkspaceReader['readTrips']>[0]): Promise<WorkspaceReading> {
      reader.reads += 1;
      if (!relay.grantBranches(proof.token).includes(branch)) throw new Error('grant does not cover branch');
      const entities = new Map<string, EntityRecord>();
      for (const { id, props } of relay.entitiesOfType(branch, TRIP_GRAPH.collectionClass, TRIP_GRAPH.types)) {
        const text = (property: string) => {
          const value = props.get(property)?.[0]?.value;
          return value?.kind === 'text' ? value.text : null;
        };
        const itemIds = [...(props.get(TRIP_GRAPH.collectionItem) ?? [])]
          .sort((a, b) => (a.position ?? '').localeCompare(b.position ?? ''))
          .flatMap(s => (s.value.kind === 'reference' ? [s.value.ref] : []));
        entities.set(
          id,
          tripRecord({ name: cell(text(TRIP_GRAPH.name)), itemIds, details: cell(text(TRIP_GRAPH.tripDetails)) })
        );
      }
      const delta: Delta = {
        reading: 'fake',
        versions: [],
        cursor: null,
        complete: true,
        after: null,
        rootIds: [...entities.keys()],
        entities,
      };
      const trips = await tripsWithDetails(delta, async ticket => {
        reader.blobReads += 1;
        const bytes = blobs.get(ticket.blob);
        if (!bytes || bytes.length !== ticket.byteLength) throw new Error('unknown blob');
        return bytes;
      });
      return { trips, head: relay.headOf(branch) };
    },
  };
  return reader;
}
