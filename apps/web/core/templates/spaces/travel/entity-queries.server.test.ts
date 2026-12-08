import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GeoDbRequestError } from '~/core/io/geodb';

const geodb = vi.hoisted(() => ({ fetchGeoDbEntity: vi.fn(), fetchGeoDbRows: vi.fn() }));

vi.mock('~/core/io/geodb', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/io/geodb')>()),
  ...geodb,
}));

const { loadTravelEntityDetail } = await import('./entity-queries.server');
const { TRAVEL_PROPERTIES, TRAVEL_SPACES, TRAVEL_TYPES } = await import('./ontology');

const ENTITY = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ENTITY_RESPONSE = {
  rows: [
    {
      entityId: ENTITY,
      cells: {
        [TRAVEL_PROPERTIES.NAME]: { type: 'value', value: 'Amalfi Coast' },
        [TRAVEL_PROPERTIES.TYPES]: { type: 'entity', id: TRAVEL_TYPES.DESTINATION, name: 'Destination' },
      },
    },
  ],
};

beforeEach(() => {
  geodb.fetchGeoDbEntity.mockReset().mockResolvedValue(ENTITY_RESPONSE);
  geodb.fetchGeoDbRows.mockReset().mockResolvedValue({ rows: [] });
});

describe('loadTravelEntityDetail', () => {
  it('reports failed, not not-found, when GeoDB is down', async () => {
    geodb.fetchGeoDbEntity.mockRejectedValue(new GeoDbRequestError('down', { status: null, code: 'network_error' }));
    expect(await loadTravelEntityDetail(TRAVEL_SPACES.WORLD_DESTINATIONS, ENTITY)).toEqual({ status: 'failed' });

    geodb.fetchGeoDbEntity.mockRejectedValue(new GeoDbRequestError('boom', { status: 502, code: 'http_error' }));
    expect(await loadTravelEntityDetail(TRAVEL_SPACES.WORLD_DESTINATIONS, ENTITY)).toEqual({ status: 'failed' });
  });

  it('reports not found for a GeoDB 404 or an entity with no rows', async () => {
    geodb.fetchGeoDbEntity.mockRejectedValue(new GeoDbRequestError('missing', { status: 404, code: 'http_error' }));
    expect(await loadTravelEntityDetail(TRAVEL_SPACES.WORLD_DESTINATIONS, ENTITY)).toEqual({ status: 'not_found' });

    geodb.fetchGeoDbEntity.mockResolvedValue({ rows: [] });
    expect(await loadTravelEntityDetail(TRAVEL_SPACES.WORLD_DESTINATIONS, ENTITY)).toEqual({ status: 'not_found' });
  });

  it('flags a related shelf whose call failed, and not one that came back empty', async () => {
    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) => {
      if (typeId === TRAVEL_TYPES.ATTRACTION) throw new Error('down');
      return { rows: [] };
    });

    const result = await loadTravelEntityDetail(TRAVEL_SPACES.WORLD_DESTINATIONS, ENTITY);
    if (result.status !== 'ok') throw new Error(`expected ok, got ${result.status}`);
    expect(result.model.name).toBe('Amalfi Coast');
    expect(result.model.relatedPrimaryFailed).toBe(true);
    expect(result.model.relatedSecondaryFailed).toBe(false);
    expect(result.model.relatedSecondary).toEqual([]);
  });
});
