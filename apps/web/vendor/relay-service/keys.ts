import { blake3 } from "@noble/hashes/blake3.js";
import { createPrivateKey, createPublicKey, sign as cryptoSign, type KeyObject } from "node:crypto";
import { readFileSync, statSync } from "node:fs";

/** The envelope package's closed scheme registry: the tag byte of an Ed25519 envelope. */
export const ED25519_SCHEME = 0x01;
/** The derive-key context a key id is BLAKE3 under, geo-db's `key.id` registry row. */
export const KEY_ID_CONTEXT = "geodb.v1.key.id";

export type ServiceKey = { readonly privateKey: KeyObject; readonly publicKey: Uint8Array; readonly keyId: Uint8Array; readonly keyIdHex: string };

const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/** A seed file as `geo-relay knowledge keygen` writes it: 64 hex digits, mode 0600. A file
 * others may read, or one not 64 digits, refuses; the seed never leaves this process. */
export function readSeedFile(path: string): Uint8Array {
  const stat = statSync(path);
  if (!stat.isFile() || (stat.mode & 0o077) !== 0) throw new Error("SeedFileExposed");
  const text = readFileSync(path, "utf8").replace(/\r?\n$/, "");
  if (!/^[0-9a-f]{64}$/.test(text)) throw new Error("SeedFileMalformed");
  return Buffer.from(text, "hex");
}

/** The Ed25519 key a 32-byte seed makes, its public half and its key id. */
export function keyFromSeed(seed: Uint8Array): ServiceKey {
  if (seed.length !== 32) throw new Error("SeedMalformed");
  const privateKey = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, seed]), format: "der", type: "pkcs8" });
  const publicKey = new Uint8Array(createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32));
  const keyId = keyIdOf(ED25519_SCHEME, publicKey);
  return { privateKey, publicKey, keyId, keyIdHex: Buffer.from(keyId).toString("hex") };
}

/** The key id of a key under a scheme: BLAKE3 under `KEY_ID_CONTEXT` over `scheme || key`. */
export function keyIdOf(scheme: number, key: Uint8Array): Uint8Array {
  const material = new Uint8Array(1 + key.length);
  material[0] = scheme; material.set(key, 1);
  return blake3(material, { context: new TextEncoder().encode(KEY_ID_CONTEXT) });
}

/** The envelope package's wire form: the scheme tag, a little-endian u16 key length, the key,
 * a little-endian u16 signature length and the signature. */
export function encodeEnvelope(scheme: number, key: Uint8Array, signature: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + key.length + signature.length);
  const view = new DataView(out.buffer);
  out[0] = scheme;
  view.setUint16(1, key.length, true); out.set(key, 3);
  view.setUint16(3 + key.length, signature.length, true); out.set(signature, 5 + key.length);
  return out;
}

/** The principal's signature envelope over a session digest: pure Ed25519 over the 32 bytes. */
export function signDigest(key: ServiceKey, digest: Uint8Array): Uint8Array {
  if (digest.length !== 32) throw new Error("DigestMalformed");
  const signature = cryptoSign(null, digest, key.privateKey);
  return encodeEnvelope(ED25519_SCHEME, key.publicKey, new Uint8Array(signature));
}

/** A UUIDv4 from 16 bytes, as Relay stamps subjects: the version and variant bits set. */
export function stampV4(bytes: Uint8Array): Uint8Array {
  const out = Uint8Array.from(bytes);
  out[6] = (out[6]! & 0x0f) | 0x40; out[8] = (out[8]! & 0x3f) | 0x80;
  return out;
}
