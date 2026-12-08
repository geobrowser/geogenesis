import { beforeEach, describe, expect, it, vi } from 'vitest';

const geodb = vi.hoisted(() => ({
  fetchGeoDbRows: vi.fn(),
  fetchGeoDbScreen: vi.fn(),
  fetchGeoDbSpaces: vi.fn(),
}));

vi.mock('~/core/io/geodb', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/io/geodb')>()),
  ...geodb,
}));

const { fetchCityAttractionsClient, fetchMoreTravelPlacesClient } = await import('./queries.client');
const { loadTravelSpaceHome } = await import('./queries.server');
const { TRAVEL_TYPES } = await import('./ontology');

const EMPTY_PAGE = { rows: [], cursor: null };
const PARIS = { slug: 'paris', spaceId: '61559f89ee4447c3ad1dda9799fb57e1', name: 'Paris', country: 'France' };

beforeEach(() => {
  geodb.fetchGeoDbRows.mockReset().mockResolvedValue(EMPTY_PAGE);
  geodb.fetchGeoDbScreen.mockReset().mockResolvedValue({ schema: { spaceName: 'Travel', types: [] } });
  geodb.fetchGeoDbSpaces.mockReset().mockResolvedValue([]);
});

describe('loadTravelSpaceHome failed vs empty', () => {
  it('lists no failed shelves when every call succeeds, even with no rows', async () => {
    const model = await loadTravelSpaceHome();
    expect(model.failedShelves).toEqual([]);
    expect(model.airports).toEqual([]);
  });

  it('marks only the shelves whose call failed', async () => {
    geodb.fetchGeoDbScreen.mockRejectedValue(new Error('down'));
    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) => {
      if (typeId === TRAVEL_TYPES.AIRPORT || typeId === TRAVEL_TYPES.DESTINATION) throw new Error('down');
      return EMPTY_PAGE;
    });

    const model = await loadTravelSpaceHome();

    expect([...model.failedShelves].sort()).toEqual(['airports', 'destinations', 'stats']);
    expect(model.spaceName).toBe('Travel');
  });

  it('marks dining as failed only when every city failed', async () => {
    let restaurantCalls = 0;
    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) => {
      if (typeId === TRAVEL_TYPES.RESTAURANT && restaurantCalls++ === 0) throw new Error('one city down');
      return EMPTY_PAGE;
    });
    expect((await loadTravelSpaceHome()).failedShelves).not.toContain('dining');

    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) => {
      if (typeId === TRAVEL_TYPES.HOTEL) throw new Error('down');
      return EMPTY_PAGE;
    });
    const model = await loadTravelSpaceHome();
    expect(model.failedShelves).toContain('stays');
    expect(model.failedShelves).not.toContain('dining');
  });
});

describe('fetchCityAttractionsClient failed vs empty', () => {
  it('resolves empty when both calls succeed with no rows', async () => {
    await expect(fetchCityAttractionsClient(PARIS)).resolves.toEqual([]);
  });

  it('resolves with what loaded when one of the two calls fails', async () => {
    geodb.fetchGeoDbRows.mockRejectedValueOnce(new Error('down'));
    await expect(fetchCityAttractionsClient(PARIS)).resolves.toEqual([]);
  });

  it('rejects when both calls fail', async () => {
    geodb.fetchGeoDbRows.mockRejectedValue(new Error('down'));
    await expect(fetchCityAttractionsClient(PARIS)).rejects.toThrow('down');
  });
});

describe('reading on paginated shelves', () => {
  it('keeps each shelf’s first-page reading next to its cursor', async () => {
    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) => {
      if (typeId === TRAVEL_TYPES.DESTINATION) return { rows: [], cursor: 'dc', reading: 'dr' };
      if (typeId === TRAVEL_TYPES.ATTRACTION) return { rows: [], cursor: 'ac', reading: 'ar' };
      return EMPTY_PAGE;
    });
    const model = await loadTravelSpaceHome();
    expect(model).toMatchObject({
      destinationsCursor: 'dc',
      destinationsReading: 'dr',
      attractionsCursor: 'ac',
      attractionsReading: 'ar',
    });
  });

  it('sends the reading with the cursor and passes the next one forward', async () => {
    geodb.fetchGeoDbRows.mockResolvedValue({ rows: [], cursor: 'c2', reading: 'r1' });
    const next = await fetchMoreTravelPlacesClient({
      spaceId: '50c40aa5b7284f6ebcc3c643deaa30f2',
      kind: 'destination',
      cursor: 'c1',
      reading: 'r1',
    });
    expect(geodb.fetchGeoDbRows.mock.calls[0]![1]).toMatchObject({ cursor: 'c1', reading: 'r1' });
    expect(next).toMatchObject({ cursor: 'c2', reading: 'r1' });
  });

  it('keeps the reading it sent when a page does not echo one', async () => {
    geodb.fetchGeoDbRows.mockResolvedValue({ rows: [], cursor: null });
    const next = await fetchMoreTravelPlacesClient({
      spaceId: '50c40aa5b7284f6ebcc3c643deaa30f2',
      kind: 'attraction',
      cursor: 'c1',
      reading: 'r1',
    });
    expect(next.reading).toBe('r1');
  });
});
