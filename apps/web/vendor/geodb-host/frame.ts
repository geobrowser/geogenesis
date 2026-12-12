/**
 * The wire frame's header (`format/wire/frame.zig`, C11.03 §1): sixteen little-endian bytes,
 * `Magic` (`"GD"`, `0x4447`), `Revision`, `Opcode`, `Flags`, `StreamId`, `PayloadLength` and a
 * `CRC32C` over the bytes before it. `geodb_next_frame` hands the host `header || payload`
 * untagged, so the host reads the header alone, to route a frame to its stream and to see the
 * `last` flag, and decodes nothing of any payload grammar.
 */
import {
  FLAG_LAST as GEN_FLAG_LAST,
  FRAME_HEADER_BYTES as GEN_FRAME_HEADER_BYTES,
  GeneratedOpcode,
  SCOPED_SINCE as GEN_SCOPED_SINCE,
  WIRE_MAGIC as GEN_WIRE_MAGIC,
} from "./wasm_abi.gen";

export const FRAME_HEADER_BYTES = GEN_FRAME_HEADER_BYTES;
export const WIRE_MAGIC = GEN_WIRE_MAGIC;
/** The one assigned flag bit: a reply's final frame (`frame.zig` `flag_last`). */
export const FLAG_LAST = GEN_FLAG_LAST;
/** The frame revision from which the flags field's high byte is the frame's scope (geo-db plan 10.26 U5, `frame.zig` `scoped_since`). */
export const SCOPED_SINCE = GEN_SCOPED_SINCE;

/** The opcodes' byte values (`frame.zig` `Opcode`, generated via `zig build bindings`). */
export const Opcode = GeneratedOpcode;
export type OpcodeName = keyof typeof Opcode;

export type FrameHeader = {
  readonly revision: number;
  readonly opcode: number;
  readonly flags: number;
  /** The session the frame runs under: `0` the connection's own, else a scope's slot (frame revision 19 on). */
  readonly scope?: number;
  readonly streamId: number;
  readonly payloadLength: number;
  readonly last: boolean;
};

export type Frame = {
  readonly header: FrameHeader;
  readonly payload: Uint8Array;
  /** `header || payload` as handed out, for a consumer that assembles sets from whole frames. */
  readonly bytes: Uint8Array;
};

export class FrameError extends Error {}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32C (Castagnoli), the header's checksum. */
export function crc32c(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function decodeFrameHeader(bytes: Uint8Array): FrameHeader {
  if (bytes.length < FRAME_HEADER_BYTES) throw new FrameError("A frame header is sixteen bytes.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, FRAME_HEADER_BYTES);
  if (view.getUint16(0, true) !== WIRE_MAGIC) throw new FrameError("Not a wire frame.");
  const crc = view.getUint32(12, true);
  if (crc !== crc32c(bytes.subarray(0, 12))) throw new FrameError("A frame header's checksum failed.");
  const revision = view.getUint8(2);
  const word = view.getUint16(4, true);
  const scoped = revision >= SCOPED_SINCE;
  const flags = scoped ? word & 0x00ff : word;
  if ((flags & ~FLAG_LAST) !== 0) throw new FrameError("A frame header carries an unassigned flag.");
  return {
    revision,
    opcode: view.getUint8(3),
    flags,
    ...(scoped ? { scope: word >>> 8 } : {}),
    streamId: view.getUint16(6, true),
    payloadLength: view.getUint32(8, true),
    last: (flags & FLAG_LAST) !== 0,
  };
}

export function encodeFrameHeader(header: Omit<FrameHeader, "last">): Uint8Array {
  const out = new Uint8Array(FRAME_HEADER_BYTES);
  const view = new DataView(out.buffer);
  view.setUint16(0, WIRE_MAGIC, true);
  view.setUint8(2, header.revision);
  view.setUint8(3, header.opcode);
  view.setUint16(4, header.flags | ((header.scope ?? 0) << 8), true);
  view.setUint16(6, header.streamId, true);
  view.setUint32(8, header.payloadLength, true);
  view.setUint32(12, crc32c(out.subarray(0, 12)), true);
  return out;
}

/** `header || payload` split; the payload's length is the header's. */
export function splitFrame(bytes: Uint8Array): Frame {
  const header = decodeFrameHeader(bytes);
  if (bytes.length !== FRAME_HEADER_BYTES + header.payloadLength)
    throw new FrameError(`A frame of ${header.payloadLength} payload bytes is ${FRAME_HEADER_BYTES + header.payloadLength} bytes, not ${bytes.length}.`);
  return { header, payload: bytes.subarray(FRAME_HEADER_BYTES), bytes };
}
