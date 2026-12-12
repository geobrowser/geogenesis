import 'server-only';

import { geodbCodec } from '~/core/relay/geodb';

import type { Codec } from '~/vendor/geodb-host/codec';
import type { EditRequest } from '~/vendor/geodb-host/edit';

/** The GeoDB encoding a trip write needs, behind an interface so tests can use a readable one. */
export interface TripsCodec {
  encodeEdit(edit: EditRequest): { request: Uint8Array; values: Uint8Array };
  encodeSaveBranch(args: { branch: string; key: string; target: number }): Uint8Array;
  /** A write's receipt: whether it is durable, and the version it wrote. */
  readReceipt(bytes: Uint8Array): { durable: boolean; versionSeq: number };
  /** A refusal's error name, for logs and the error message. */
  refusalName(bytes: Uint8Array): string;
}

export function codecFrom(codec: Codec): TripsCodec {
  return {
    encodeEdit: edit => codec.encodeRecordedEdit(edit),
    encodeSaveBranch: args => codec.encodeSaveBranch(args),
    readReceipt: bytes => {
      const receipt = codec.flattenReceipt(bytes);
      return { durable: receipt.durable, versionSeq: receipt.versionSeq };
    },
    refusalName: bytes => {
      try {
        return codec.decodeError(bytes).name || 'refused';
      } catch {
        return 'refused';
      }
    },
  };
}

/** The vendored WASM codec, loaded once. */
export async function geodbTripsCodec(): Promise<TripsCodec> {
  return codecFrom(await geodbCodec());
}
