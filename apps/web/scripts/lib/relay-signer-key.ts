import { randomBytes, randomUUID } from 'node:crypto';
import { closeSync, openSync, writeSync } from 'node:fs';

import { keyFromSeed, readSeedFile } from '../../vendor/relay-service/keys';

export type SignerKeyReport = { publicKeyHex: string; keyIdHex: string; subject: string };

/**
 * Makes a Relay signer key: a fresh 32-byte seed written only to `seedPath` (mode 0600, refused if
 * the file exists), read back through relay-service's own reader, and what Relay's registration
 * needs: the public key, its key id and a fresh service subject (UUIDv4, dashless).
 */
export function makeSignerKey(seedPath: string): SignerKeyReport {
  const seed = randomBytes(32);
  const fd = openSync(seedPath, 'wx', 0o600);
  try {
    writeSync(fd, `${seed.toString('hex')}\n`);
  } finally {
    closeSync(fd);
  }
  seed.fill(0);
  const key = keyFromSeed(readSeedFile(seedPath));
  return {
    publicKeyHex: Buffer.from(key.publicKey).toString('hex'),
    keyIdHex: key.keyIdHex,
    subject: randomUUID().replace(/-/g, ''),
  };
}
