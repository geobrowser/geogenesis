import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Codec } from '~/vendor/geodb-host/codec';

/**
 * The vendored GeoDB WASM client (`vendor/geodb-host`), loaded once per process and checked
 * against its pinned SHA-256 (`client.json`), so a changed file never runs.
 */
let codec: Promise<Codec> | null = null;
let wasm: Promise<ArrayBuffer> | null = null;

export function geodbWasm(): Promise<ArrayBuffer> {
  wasm ??= (async () => {
    const dir = assetDir();
    const [bytes, release] = await Promise.all([
      readFile(join(dir, 'geodb-client.wasm')),
      readFile(join(dir, 'client.json'), 'utf8').then(text => JSON.parse(text) as { sha256: string }),
    ]);
    if (createHash('sha256').update(bytes).digest('hex') !== release.sha256) throw new Error('GeoDB client digest mismatch');
    return Uint8Array.from(bytes).buffer;
  })().catch(error => {
    wasm = null;
    throw error;
  });
  return wasm;
}

export function geodbCodec(): Promise<Codec> {
  codec ??= geodbWasm()
    .then(bytes => Codec.load(bytes))
    .catch(error => {
      codec = null;
      throw error;
    });
  return codec;
}

function assetDir(): string {
  const candidates = [
    join(process.cwd(), 'vendor/geodb-host/assets'),
    join(process.cwd(), 'apps/web/vendor/geodb-host/assets'),
  ];
  const found = candidates.find(candidate => existsSync(join(candidate, 'geodb-client.wasm')));
  if (!found) throw new Error('GeoDB client not found');
  return found;
}
