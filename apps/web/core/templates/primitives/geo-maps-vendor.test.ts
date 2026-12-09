import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import manifest from '../../../public/vendor/geo-maps/manifest.json';
import { GEO_MAPS_WASM_PATH, GEO_MAPS_WEB_PATH } from './geo-maps-vendor';

const publicDir = path.resolve(__dirname, '../../../public');
const read = (servedPath: string) => fs.readFileSync(path.join(publicDir, servedPath));
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

describe('vendored geo maps module', () => {
  it('serves the files the manifest records, unchanged', () => {
    expect(GEO_MAPS_WEB_PATH).toBe(manifest.files.module.path);
    expect(GEO_MAPS_WASM_PATH).toBe(manifest.files.wasm.path);
    for (const file of Object.values(manifest.files)) {
      const bytes = read(file.path);
      expect(sha256(bytes)).toBe(file.sha256);
      expect(file.path).toContain(file.sha256.slice(0, 12));
    }
    expect(fs.readdirSync(path.join(publicDir, 'vendor/geo-maps')).sort()).toEqual(
      ['manifest.json', ...Object.values(manifest.files).map(file => path.basename(file.path))].sort()
    );
  });

  it('loads no further code: no imports, importScripts, eval or script elements', () => {
    const source = read(GEO_MAPS_WEB_PATH).toString('utf8');
    expect(source).not.toMatch(/\bimport\s*\(|^\s*import\s|\bimportScripts\s*\(|\beval\s*\(|\bnew Function\s*\(/m);
    expect(source).not.toMatch(/createElement\(\s*["'`]script/);
    // The worker's inline source keeps its own, which resolves against a blob: URL.
    expect(source.trimEnd()).not.toMatch(/sourceMappingURL=\S+$/);
    expect(read(GEO_MAPS_WASM_PATH).subarray(0, 4).toString('hex')).toBe('0061736d');
  });
});
