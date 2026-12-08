// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { keyFromSeed } from '../../vendor/relay-service/keys';
import { makeSignerKey } from './relay-signer-key';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true })));

describe('makeSignerKey', () => {
  it('writes a 0600 seed file and reports the key it makes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-key-'));
    dirs.push(dir);
    const path = join(dir, 'seed');
    const report = makeSignerKey(path);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    const seed = Buffer.from(readFileSync(path, 'utf8').trim(), 'hex');
    const key = keyFromSeed(seed);
    expect(report.publicKeyHex).toBe(Buffer.from(key.publicKey).toString('hex'));
    expect(report.keyIdHex).toBe(key.keyIdHex);
    expect(report.subject).toMatch(/^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/);
  });

  it('refuses to overwrite an existing seed', () => {
    const dir = mkdtempSync(join(tmpdir(), 'relay-key-'));
    dirs.push(dir);
    const path = join(dir, 'seed');
    makeSignerKey(path);
    const before = readFileSync(path, 'utf8');
    expect(() => makeSignerKey(path)).toThrow(/EEXIST/);
    expect(readFileSync(path, 'utf8')).toBe(before);
  });
});
