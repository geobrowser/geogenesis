import { randomBytes, randomUUID } from 'node:crypto';
import { closeSync, openSync, writeSync } from 'node:fs';

import { keyFromSeed, readSeedFile } from '../../vendor/relay-service/keys';

export type SignerKeyReport = { publicKeyHex: string; keyIdHex: string; subject: string };

/**
 * Writes a fresh 32-byte seed only to `seedPath` (0600, never overwrites) and returns what Relay's
 * registration needs: public key, key id and a fresh service subject.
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
