import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AVATAR_PROPERTY_ID } from '~/core/constants';
import { queryClient } from '~/core/query-client';

import { getEntities, getFact, runQuery, toRow } from './client';
import { FIXTURES_UNAVAILABLE, provideFixtureData } from './fixture-source';
import { FIXTURES } from './fixtures';
import { SystemIds } from './ids';
import { geoQuery } from './transport';

vi.mock('./transport', () => ({ EXPLAINER_STALE_MS: 60_000, geoQuery: vi.fn() }));

const geoQueryMock = vi.mocked(geoQuery);

const SPACE_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SPACE_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PAGES = 'ff4e18668c93440481e122d8a170bf61';
const AUTHORS = '91a9e2f6e51a48f7a8a8f2e3ad9d4fd1';
const BOOK = 'cccccccccccccccccccccccccccccccc';

function rawEntity(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `Entity ${id.slice(0, 4)}`,
    description: null,
    spaceIds: [SPACE_A, SPACE_B],
    types: [{ id: 'cccccccccccccccccccccccccccccccc', name: 'Book' }],
    valuesList: [
      { spaceId: SPACE_A, propertyId: PAGES, property: { name: 'Pages', dataTypeName: 'Integer' }, integer: '480' },
      { spaceId: SPACE_B, propertyId: PAGES, property: { name: 'Pages', dataTypeName: 'Integer' }, integer: '500' },
      {
        spaceId: SPACE_B,
        propertyId: SystemIds.NAME_PROPERTY,
        property: { name: 'Name', dataTypeName: 'Text' },
        text: 'x',
      },
    ],
    relationsList: [
      {
        spaceId: SPACE_B,
        typeId: AUTHORS,
        type: { name: 'Authors' },
        toEntity: { id: 'dddddddddddddddddddddddddddddddd', name: 'Brandon Sanderson', valuesList: [] },
      },
      {
        spaceId: SPACE_B,
        typeId: AVATAR_PROPERTY_ID,
        type: { name: 'Avatar' },
        toEntity: { id: 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', name: null, valuesList: [{ text: 'ipfs://abc' }] },
      },
    ],
    ...overrides,
  };
}

beforeEach(() => {
  geoQueryMock.mockReset();
  queryClient.clear();
});

describe('toRow', () => {
  it('reads values from the space with the most data, and an image from the avatar', () => {
    const row = toRow(rawEntity('11111111111111111111111111111111') as never);
    // Space B holds 1 value + 2 relations, A holds 1 value: B wins.
    expect(row.primarySpace).toBe(SPACE_B);
    expect(row.values.Pages).toBe(500);
    expect(row.valuesById[PAGES]).toBe(500);
    expect(row.relations.Authors).toEqual([{ id: 'dddddddddddddddddddddddddddddddd', name: 'Brandon Sanderson' }]);
    expect(row.image).toMatch(/\/ipfs\/abc$/);
    // Name is not a field: it is `row.name`.
    expect(row.values.Name).toBeUndefined();
  });

  it('prefers the requested space', () => {
    const row = toRow(rawEntity('11111111111111111111111111111111') as never, SPACE_A);
    expect(row.values.Pages).toBe(480);
    expect(row.primarySpace).toBe(SPACE_A);
  });
});

describe('runQuery', () => {
  it('maps a page query to the API filter and scopes values to a single space', async () => {
    geoQueryMock.mockResolvedValueOnce({ entities: [rawEntity('11111111111111111111111111111111')] });
    const rows = await runQuery({
      types: ['cccccccccccccccccccccccccccccccc'],
      space: SPACE_A,
      where: [{ relation: AUTHORS, to: 'dddddddddddddddddddddddddddddddd' }],
      limit: 5,
    });
    expect(rows).toHaveLength(1);
    const variables = geoQueryMock.mock.calls[0][1] as Record<string, unknown>;
    expect(variables).toMatchObject({
      spaceId: SPACE_A,
      typeIds: { in: ['cccccccccccccccccccccccccccccccc'] },
      first: 5,
      filter: {
        relations: { some: { typeId: { is: AUTHORS }, toEntityId: { in: ['dddddddddddddddddddddddddddddddd'] } } },
      },
      valueFilter: { spaceId: { is: SPACE_A } },
    });
  });

  it('compares a string to the date, datetime and text columns', async () => {
    geoQueryMock.mockResolvedValue({ entities: [] });
    await runQuery({ types: [BOOK], where: [{ property: PAGES, value: '2024-01-01' }] });
    await runQuery({ types: [BOOK], where: [{ property: PAGES, op: 'neq', value: '2024-01-01' }] });
    const [eq, neq] = geoQueryMock.mock.calls.map(c => (c[1] as { filter: { values: { some: unknown } } }).filter);
    expect(eq.values.some).toMatchObject({
      propertyId: { is: PAGES },
      or: [{ date: { is: '2024-01-01' } }, { datetime: { is: '2024-01-01' } }, { text: { is: '2024-01-01' } }],
    });
    expect(neq.values.some).toMatchObject({
      and: [
        { date: { isNot: '2024-01-01' } },
        { datetime: { isNot: '2024-01-01' } },
        { text: { isNot: '2024-01-01' } },
      ],
    });
  });

  it('sorts every match by name before applying offset and limit', async () => {
    const named = ['Delta', 'alpha', 'Charlie', 'bravo'].map((name, i) => rawEntity(`${i + 1}`.repeat(32), { name }));
    geoQueryMock.mockResolvedValueOnce({ entities: named });
    const rows = await runQuery({ types: [BOOK], sort: { property: 'name' }, offset: 1, limit: 2 });
    expect(rows.map(r => r.name)).toEqual(['bravo', 'Charlie']);
    expect(geoQueryMock.mock.calls[0][1]).toMatchObject({ first: 1000, offset: 0 });
  });

  it('refuses a name sort when the matches exceed what one request returns', async () => {
    geoQueryMock.mockResolvedValueOnce({
      entities: Array.from({ length: 1000 }, (_, i) => rawEntity(i.toString(16).padStart(32, '0'))),
    });
    await expect(runQuery({ types: [BOOK], sort: { property: 'name' }, limit: 5 })).rejects.toThrow(/sorting by name/);
  });

  it('keeps explicit ids in their order, then pages', async () => {
    const ids = ['3', '1', '2'].map(d => d.repeat(32));
    geoQueryMock.mockResolvedValueOnce({ entities: [...ids].sort().map(id => rawEntity(id)) });
    const rows = await runQuery({ ids, offset: 1, limit: 1 });
    expect(rows.map(r => r.id)).toEqual([ids[1]]);
    expect(geoQueryMock.mock.calls[0][1]).toMatchObject({ first: 3, offset: 0 });
  });

  it('refuses fixture queries unless fixture data was provided', async () => {
    await expect(runQuery({ fixture: 'datacenters-water' })).rejects.toThrow(FIXTURES_UNAVAILABLE);
  });

  it('evaluates fixture queries locally without a request', async () => {
    provideFixtureData(FIXTURES);
    const rows = await runQuery({ fixture: 'datacenters-water', limit: 3 }).finally(() => provideFixtureData(null));
    expect(rows.length).toBe(3);
    expect(geoQueryMock).not.toHaveBeenCalled();
  });
});

describe('getEntities', () => {
  it('batches ids asked for in the same tick into one request and caches them', async () => {
    const a = '11111111111111111111111111111111';
    const b = '22222222222222222222222222222222';
    geoQueryMock.mockResolvedValueOnce({ entities: [rawEntity(a), rawEntity(b)] });

    const [first, second] = await Promise.all([getEntities([a]), getEntities([b, '33333333333333333333333333333333'])]);
    expect(geoQueryMock).toHaveBeenCalledTimes(1);
    expect(first.get(a)?.id).toBe(a);
    expect(second.get(b)?.id).toBe(b);
    expect(second.has('33333333333333333333333333333333')).toBe(false);

    await getEntities([a, b]);
    expect(geoQueryMock).toHaveBeenCalledTimes(1);
  });
});

describe('getFact', () => {
  it('reads the value in the requested space and lists every space that has it', async () => {
    const entity = '11111111111111111111111111111111';
    geoQueryMock.mockImplementation(async (_doc, variables) => {
      if ('valueFilter' in (variables as object)) {
        const raw = rawEntity(entity);
        return {
          entity: { ...raw, valuesList: raw.valuesList.filter(v => v.propertyId === PAGES), relationsList: [] },
        };
      }
      return { property: { id: PAGES, name: 'Pages', dataTypeName: 'Integer' } };
    });

    const fact = await getFact(entity, PAGES, SPACE_A);
    expect(fact?.value).toBe(480);
    expect(fact?.spaceId).toBe(SPACE_A);
    expect(fact?.bySpace.map(b => b.spaceId)).toEqual([SPACE_A, SPACE_B]);
    expect(fact?.property.name).toBe('Pages');
  });
});
