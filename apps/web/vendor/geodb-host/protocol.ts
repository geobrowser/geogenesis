/** The messages between the host (main thread) and its worker, one worker a store. */
import type { ConnectOptions } from "./module";
import type { EditRequest } from "./edit";

export type Command =
  | { readonly type: "init"; readonly id: number; readonly wasm: ArrayBuffer; readonly ring: SharedArrayBuffer }
  | { readonly type: "ring"; readonly id: number; readonly ring: SharedArrayBuffer }
  | { readonly type: "connect"; readonly id: number; readonly options: ConnectOptions }
  | { readonly type: "authenticateBearer"; readonly id: number; readonly token: Uint8Array }
  /** The proof's first half: the digest the principal signs (`done` with its 32 bytes). */
  | { readonly type: "challengeToSign"; readonly id: number; readonly token: Uint8Array }
  /** The proof's second half: `Authenticate` with the signer's envelope over the digest. */
  | { readonly type: "finishAuthenticate"; readonly id: number; readonly token: Uint8Array; readonly proof: Uint8Array }
  /** An edit built in the worker's module and sent with its value frames (`done` with the stream id). */
  | { readonly type: "applyEdit"; readonly id: number; readonly request: EditRequest; readonly scope?: number }
  /** A payload under an opcode on an open stream: a subscription's replenish or unsubscribe. */
  | { readonly type: "sendOn"; readonly id: number; readonly opcode: number; readonly stream: number; readonly payload: Uint8Array; readonly scope?: number }
  | { readonly type: "ping"; readonly id: number; readonly nonce: bigint }
  | { readonly type: "submit"; readonly id: number; readonly opcode: number; readonly payload: Uint8Array; readonly scope?: number }
  /** The scopes the node holds for this connection (`done` with the count; geo-db plan 10.26 U5). */
  | { readonly type: "maxScopes"; readonly id: number }
  /** Negotiated 64-bit wire `Capabilities` bitmask (`done` with bigint; DR-200). */
  | { readonly type: "capabilities"; readonly id: number }
  /** The digest a proved scope's principal signs for `token` (`done` with its 32 bytes). */
  | { readonly type: "scopeDigest"; readonly id: number; readonly token: Uint8Array }
  | { readonly type: "pump"; readonly id: number; readonly cap: number }
  | { readonly type: "grant"; readonly id: number }
  /** `CancelStream` on a stream a submit opened. */
  | { readonly type: "cancel"; readonly id: number; readonly stream: number }
  | { readonly type: "close"; readonly id: number };

export type Reply =
  | { readonly type: "ready" }
  /** `geodb_host_write`: bytes for the socket, one frame a message. */
  | { readonly type: "send"; readonly bytes: Uint8Array }
  /** `geodb_host_close`: the module closed its transport. */
  | { readonly type: "closed" }
  | { readonly type: "done"; readonly id: number; readonly value?: number | bigint | Uint8Array | null }
  | { readonly type: "frame"; readonly id: number; readonly bytes: Uint8Array; readonly extra?: readonly Uint8Array[] }
  | { readonly type: "failed"; readonly id: number; readonly status: string; readonly message: string; readonly refusal: Uint8Array | null };
