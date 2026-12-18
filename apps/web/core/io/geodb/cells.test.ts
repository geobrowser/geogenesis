import { describe, expect, it } from 'vitest';

import {
  cellBoolean,
  cellEntity,
  cellNumber,
  cellPoint,
  cellText,
  parseGeoDbPoint,
  resolveKnowledgeImageUrl,
} from './cells';
import type { GeoTableRow } from './types';

describe('GeoDB cell helpers', () => {
  it('parses lon, lat points into { lat, lon } and rejects out-of-range values', () => {
    expect(parseGeoDbPoint('44.42415, 32.522907')).toEqual({ lat: 32.522907, lon: 44.42415 });
    expect(parseGeoDbPoint('-74.006, 40.7128')).toEqual({ lat: 40.7128, lon: -74.006 });
    expect(parseGeoDbPoint('200, 10')).toBeNull();
    expect(parseGeoDbPoint('10, 95')).toBeNull();
    expect(parseGeoDbPoint('not a point')).toBeNull();
  });

  it('extracts text, number, boolean, entity, and point values from GeoDB list cells', () => {
    const row: GeoTableRow = {
      entityId: 'e1',
      cells: {
        name: { type: 'list', items: [{ type: 'value', valueType: 'text', value: 'Amalfi Coast' }] },
        days: { type: 'list', items: [{ type: 'value', valueType: 'integer', value: '4' }] },
        unesco: { type: 'list', items: [{ type: 'value', valueType: 'boolean', value: true }] },
        country: { type: 'list', items: [{ type: 'entity', kind: 'entity', id: 'c1', name: 'Italy' }] },
        coords: { type: 'list', items: [{ type: 'value', valueType: 'point', value: '14.6029, 40.6333' }] },
      },
    };

    expect(cellText(row, 'name')).toBe('Amalfi Coast');
    expect(cellNumber(row, 'days')).toBe(4);
    expect(cellBoolean(row, 'unesco')).toBe(true);
    expect(cellEntity(row, 'country')).toEqual({ id: 'c1', name: 'Italy' });
    expect(cellPoint(row, 'coords')).toEqual({ lat: 40.6333, lon: 14.6029 });
    expect(cellText(row, 'missing')).toBeNull();
  });

  it('resolves Wikimedia Commons filenames, proxies Wikimedia URLs, and filters locator SVGs', () => {
    expect(resolveKnowledgeImageUrl('DSC 0658-Recovered.jpg', 640)).toBe(
      '/api/geodb/image?url=' +
        encodeURIComponent('https://commons.wikimedia.org/wiki/Special:FilePath/DSC_0658-Recovered.jpg?width=640')
    );
    expect(resolveKnowledgeImageUrl('https://thumb.wikimedia.org/example.jpg')).toBe(
      '/api/geodb/image?url=' + encodeURIComponent('https://thumb.wikimedia.org/example.jpg')
    );
    expect(resolveKnowledgeImageUrl('http://upload.wikimedia.org/a.jpg')).toBe(
      '/api/geodb/image?url=' + encodeURIComponent('https://upload.wikimedia.org/a.jpg')
    );
    expect(resolveKnowledgeImageUrl('https://example.com/photo.jpg')).toBe('https://example.com/photo.jpg');
    expect(resolveKnowledgeImageUrl('https://thumb.wikimedia.org/Tuscany_in_Italy.svg.png')).toBeNull();
    expect(resolveKnowledgeImageUrl('')).toBeNull();
    expect(resolveKnowledgeImageUrl(null)).toBeNull();
  });
});
