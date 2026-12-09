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
const { startTravelHomeShelves } = await import('./queries.server');
const { TRAVEL_TYPES } = await import('./ontology');

const EMPTY_PAGE = { rows: [], cursor: null };
const PARIS = { slug: 'paris', spaceId: '61559f89ee4447c3ad1dda9799fb57e1', name: 'Paris', country: 'France' };

beforeEach(() => {
  geodb.fetchGeoDbRows.mockReset().mockResolvedValue(EMPTY_PAGE);
  geodb.fetchGeoDbScreen.mockReset().mockResolvedValue({ schema: { spaceName: 'Travel', types: [] } });
  geodb.fetchGeoDbSpaces.mockReset().mockResolvedValue([]);
});

const ROOT = '50c40aa5b7284f6ebcc3c643deaa30f2';

async function resolveAll<T extends Record<string, Promise<unknown> | undefined>>(shelves: T) {
  const entries = await Promise.all(Object.entries(shelves).map(async ([key, value]) => [key, await value] as const));
  return Object.fromEntries(entries) as { [K in keyof T]-?: Awaited<NonNullable<T[K]>> };
}

function rowTypes() {
  return geodb.fetchGeoDbRows.mock.calls.map(([, options]) => (options as { typeId: string }).typeId);
}

describe('startTravelHomeShelves', () => {
  it('starts only the active tab’s shelves', async () => {
    const shelves = startTravelHomeShelves(ROOT, 'transit');
    expect(Object.keys(shelves).sort()).toEqual(['airlines', 'airports', 'stats']);
    await resolveAll(shelves);
    expect(new Set(rowTypes())).toEqual(new Set([TRAVEL_TYPES.AIRPORT, TRAVEL_TYPES.AIRLINE]));
  });

  it('loads no rows for My Trips', async () => {
    const shelves = startTravelHomeShelves(ROOT, 'trips');
    expect(Object.keys(shelves)).toEqual(['stats']);
    await resolveAll(shelves);
    expect(geodb.fetchGeoDbRows).not.toHaveBeenCalled();
  });

  it('returns without waiting for any GeoDB call', () => {
    geodb.fetchGeoDbRows.mockReturnValue(new Promise(() => {}));
    const shelves = startTravelHomeShelves(ROOT, 'discover');
    expect(Object.keys(shelves).length).toBe(9);
  });

  it('reads curated data with a 300 s revalidate, and optional shelves with a 4 s timeout', async () => {
    await resolveAll(startTravelHomeShelves(ROOT, 'discover'));
    const byType = new Map(geodb.fetchGeoDbRows.mock.calls.map(([, options]) => [options.typeId, options]));
    expect(byType.get(TRAVEL_TYPES.DESTINATION)).toMatchObject({ revalidate: 300 });
    expect(byType.get(TRAVEL_TYPES.DESTINATION).timeoutMs).toBeUndefined();
    expect(byType.get(TRAVEL_TYPES.TRAVEL_REGION)).toMatchObject({ revalidate: 300, timeoutMs: 4000 });
    expect(byType.get(TRAVEL_TYPES.RESTAURANT)).toMatchObject({ revalidate: 300, timeoutMs: 4000 });
    expect(geodb.fetchGeoDbScreen.mock.calls[0]![1]).toMatchObject({ revalidate: 300, timeoutMs: 4000 });
  });
});

describe('map pins', () => {
  it('resolve without waiting on the airports call', async () => {
    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) =>
      typeId === TRAVEL_TYPES.AIRPORT ? new Promise(() => {}) : EMPTY_PAGE
    );
    const shelves = startTravelHomeShelves(ROOT, 'discover');
    expect(shelves.airports).toBeDefined();
    const pins = await shelves.mapPins!;
    expect(pins.length).toBeGreaterThan(0);
    expect(pins.some(pin => pin.kind === 'airport')).toBe(false);
  });
});

describe('stats', () => {
  it('keeps only complete, positive counts', async () => {
    geodb.fetchGeoDbScreen.mockResolvedValue({
      schema: {
        spaceName: 'Travel',
        types: [
          { id: TRAVEL_TYPES.DESTINATION, members: 7312 },
          { id: TRAVEL_TYPES.ATTRACTION, members: 40, membersPartial: true },
          { id: TRAVEL_TYPES.AIRPORT, members: 0 },
          { id: TRAVEL_TYPES.AIRLINE },
        ],
      },
    });
    const { stats } = await resolveAll(startTravelHomeShelves(ROOT, 'trips'));
    expect(stats).toEqual({ destinations: 7312, flagshipCities: expect.any(Number) });
  });
});

describe('home shelves failed vs empty', () => {
  it('marks nothing failed when every call succeeds, even with no rows', async () => {
    const data = await resolveAll(startTravelHomeShelves(ROOT, 'transit'));
    expect(data.airports).toEqual({ data: [], failed: false });
    expect(data.airlines).toEqual({ data: [], failed: false });
    expect(data.stats).not.toBeNull();
  });

  it('marks only the shelves whose call failed', async () => {
    geodb.fetchGeoDbScreen.mockRejectedValue(new Error('down'));
    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) => {
      if (typeId === TRAVEL_TYPES.AIRPORT || typeId === TRAVEL_TYPES.DESTINATION) throw new Error('down');
      return EMPTY_PAGE;
    });

    const transit = await resolveAll(startTravelHomeShelves(ROOT, 'transit'));
    expect(transit.airports.failed).toBe(true);
    expect(transit.airlines.failed).toBe(false);
    expect(transit.stats).toBeNull();

    const destinations = await resolveAll(startTravelHomeShelves(ROOT, 'destinations'));
    expect(destinations.destinations).toEqual({ data: { items: [], cursor: null, reading: null }, failed: true });
    expect(destinations.regions.failed).toBe(false);
  });

  it('marks dining as failed only when every city failed', async () => {
    let restaurantCalls = 0;
    geodb.fetchGeoDbRows.mockImplementation(async (_space: string, { typeId }: { typeId: string }) => {
      if (typeId === TRAVEL_TYPES.RESTAURANT && restaurantCalls++ === 0) throw new Error('one city down');
      if (typeId === TRAVEL_TYPES.HOTEL) throw new Error('down');
      return EMPTY_PAGE;
    });
    const data = await resolveAll(startTravelHomeShelves(ROOT, 'eat-and-stay'));
    expect(data.dining.failed).toBe(false);
    expect(data.stays.failed).toBe(true);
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
    const data = await resolveAll(startTravelHomeShelves(ROOT, 'discover'));
    expect(data.destinations.data).toMatchObject({ cursor: 'dc', reading: 'dr' });
    expect(data.attractions.data).toMatchObject({ cursor: 'ac', reading: 'ar' });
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
