import 'server-only';

/**
 * Relay's envelope for a GeoDB write (as Tables' `relay/workspace.ts`): a kind byte (0 ApplyEdit,
 * 1 SaveBranch, 2 ApplyAndSeal + 16-byte seal key), then request and values, each u32-LE prefixed.
 */
export function graphEnvelope(kind: 0 | 1 | 2, request: Uint8Array, values: Uint8Array, sealKey?: string): Uint8Array {
  const header = kind === 2 ? 25 : 9;
  const length = header + request.length + values.length;
  if (request.length > 1024 * 1024 || length > 8 * 1024 * 1024) throw new Error('EditTooLarge');
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  bytes[0] = kind;
  let offset = 1;
  if (kind === 2) {
    if (!sealKey || !/^[0-9a-f]{32}$/.test(sealKey)) throw new Error('SealKeyMalformed');
    bytes.set(Buffer.from(sealKey, 'hex'), offset);
    offset += 16;
  }
  view.setUint32(offset, request.length, true);
  offset += 4;
  bytes.set(request, offset);
  offset += request.length;
  view.setUint32(offset, values.length, true);
  offset += 4;
  bytes.set(values, offset);
  return bytes;
}

/** The parts of an envelope: the inverse of `graphEnvelope`, for tests and the fake Relay. */
export function readGraphEnvelope(bytes: Uint8Array): {
  kind: number;
  sealKey: string | null;
  request: Uint8Array;
  values: Uint8Array;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kind = bytes[0]!;
  let offset = 1;
  let sealKey: string | null = null;
  if (kind === 2) {
    sealKey = Buffer.from(bytes.subarray(1, 17)).toString('hex');
    offset = 17;
  }
  const requestLength = view.getUint32(offset, true);
  offset += 4;
  const request = bytes.subarray(offset, offset + requestLength);
  offset += requestLength;
  const valuesLength = view.getUint32(offset, true);
  offset += 4;
  return { kind, sealKey, request, values: bytes.subarray(offset, offset + valuesLength) };
}
