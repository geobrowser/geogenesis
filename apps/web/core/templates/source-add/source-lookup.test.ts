import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { Effect } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sourcesIngestionLink, topicCoverageIngestionLink } from '../adapters/source-ingestion-links';
import { TEMPLATE_ONTOLOGY } from '../ontology';
import { findPublisher, findReusableSource, lookUpSource } from './source-lookup';

const graphql = vi.hoisted(() => vi.fn());
vi.mock('~/core/io/graphql-client', () => ({ graphql }));
const fetchSpaceTypes = vi.hoisted(() => vi.fn());
vi.mock('~/core/io/subgraph/fetch-personal-space-ids', () => ({ fetchSpaceTypes }));

const [PAGE, PAGE_SPACE, MINE, S1, S2, FAR] = ['a', 'b', 'e', '1', '2', 'f'].map(c => c.repeat(32)) as [
  string,
  string,
  string,
  string,
  string,
  string,
];
const [STRANGER, UNKNOWN] = ['8'.repeat(32), '9'.repeat(32)];
const url = 'https://example.com/a';
const value = (entityId: string, spaceId: string) => ({ entityId, spaceId, entity: { name: `n${entityId[0]}` } });

/** Answers by operation: sources by URL, links, publishers. */
function answer({ values = [] as unknown[], relations = [] as unknown[], entities = [] as unknown[] }) {
  graphql.mockImplementation(({ decoder }: { decoder: (data: unknown) => unknown }) =>
    Effect.succeed(decoder({ values, relations, entities }))
  );
}
const look = (listedIds: string[] = [], link = sourcesIngestionLink(PAGE, 'Gaza', PAGE_SPACE)) =>
  lookUpSource({
    url,
    link,
    pageSpaceId: PAGE_SPACE,
    viewerSpaceId: MINE,
    listedIds,
  });

beforeEach(() => {
  graphql.mockReset();
  fetchSpaceTypes.mockReset().mockResolvedValue(new Map([FAR, S1].map(id => [id, 'DAO'])));
});

describe('lookUpSource', () => {
  it('a link nobody has published is new', async () => {
    answer({});
    expect(await look()).toEqual({ kind: 'new' });
    expect(graphql).toHaveBeenCalledTimes(1);
  });
  it('a row the section lists is a duplicate', async () => {
    answer({ values: [value(S1, FAR)] });
    expect(await look([S1])).toMatchObject({ kind: 'duplicate', isPage: false, match: { id: S1 } });
  });
  it("a source linked in the page's or the viewer's space is a duplicate", async () => {
    answer({ values: [value(S1, FAR)], relations: [{ fromEntityId: PAGE, toEntityId: S1 }] });
    expect(await look()).toMatchObject({ kind: 'duplicate', isPage: false });
    expect(graphql.mock.calls[1]![0].variables).toMatchObject({
      fromIds: [PAGE],
      toIds: [S1],
      spaceIds: [PAGE_SPACE, MINE],
    });
  });
  it('on a Topic, reads the link the Topic section reads', async () => {
    answer({ values: [value(S1, FAR)], relations: [{ fromEntityId: S1, toEntityId: PAGE }] });
    expect(await look([], topicCoverageIngestionLink(PAGE, 'Gaza', PAGE_SPACE))).toMatchObject({ kind: 'duplicate' });
    expect(graphql.mock.calls[1]![0].variables).toMatchObject({
      typeId: TEMPLATE_ONTOLOGY.TOPICS_PROPERTY_ID,
      fromIds: [S1],
      toIds: [PAGE],
    });
  });
  it("the page's own link is refused", async () => {
    answer({ values: [value(PAGE, FAR)] });
    expect(await look()).toMatchObject({ kind: 'duplicate', isPage: true });
  });
  it.each([
    ["the page space's", [value(S1, FAR), value(S1, MINE), value(S2, PAGE_SPACE)], { id: S2, spaceId: PAGE_SPACE }],
    ["the viewer's", [value(S1, FAR), value(S1, S1), value(S2, MINE)], { id: S2, spaceId: MINE }],
    ['the most published', [value(S1, FAR), value(S2, FAR), value(S2, S1)], { id: S2, spaceId: FAR }],
  ])('of several elsewhere, links to %s', async (_name, values, match) => {
    answer({ values });
    expect(await look()).toMatchObject({ kind: 'existing', match });
  });
  it.each([
    ["only in a stranger's personal space", [value(S1, STRANGER)], { kind: 'new' }],
    ['only in a space of unknown type', [value(S1, UNKNOWN)], { kind: 'new' }],
    [
      "a stranger's, and another in a public space",
      [value(S1, STRANGER), value(S2, FAR)],
      { kind: 'existing', match: { id: S2, spaceId: FAR } },
    ],
    [
      'one source in both, opened in the public space',
      [value(S1, STRANGER), value(S1, FAR)],
      { kind: 'existing', match: { id: S1, spaceId: FAR } },
    ],
    [
      'personal spaces do not count towards most published',
      [value(S1, FAR), value(S1, STRANGER), value(S1, UNKNOWN), value(S2, FAR), value(S2, S1)],
      { kind: 'existing', match: { id: S2 } },
    ],
    [
      "the viewer's over a public one",
      [value(S1, FAR), value(S2, MINE)],
      { kind: 'existing', match: { id: S2, spaceId: MINE } },
    ],
  ])('reuse: %s', async (_name, values, expected) => {
    fetchSpaceTypes.mockResolvedValue(
      new Map([
        [STRANGER, 'PERSONAL'],
        [FAR, 'DAO'],
        [S1, 'DAO'],
      ])
    );
    answer({ values });
    expect(await look()).toMatchObject(expected);
  });
  it("a stranger's source already on the page is still a duplicate", async () => {
    answer({ values: [value(S1, STRANGER)], relations: [{ fromEntityId: PAGE, toEntityId: S1 }] });
    expect(await look()).toMatchObject({ kind: 'duplicate' });
  });
  it('throws when the space types cannot be read', async () => {
    answer({ values: [value(S1, FAR)] });
    fetchSpaceTypes.mockRejectedValue(new Error('down'));
    await expect(look()).rejects.toThrow();
  });
  it('throws when the graph cannot answer', async () => {
    graphql.mockReturnValue(Effect.fail(new Error('down')));
    await expect(look()).rejects.toThrow();
  });
});

describe('findPublisher', () => {
  const SITE = TEMPLATE_ONTOLOGY.WEBSITE_PROPERTY_ID;
  const at = (spaceId: string, site: string | null, name = 'Reuters') => [
    { propertyId: SystemIds.NAME_PROPERTY, spaceId, text: name },
    ...(site ? [{ propertyId: SITE, spaceId, text: site }] : []),
  ];
  const publisher = (id: string, ...values: ReturnType<typeof at>[]) => ({
    id,
    name: 'Reuters',
    valuesList: values.flat(),
  });
  const find = (url = 'https://www.reuters.com/a', name: string | null = 'Reuters') =>
    findPublisher(name, url, { pageSpaceId: PAGE_SPACE, viewerSpaceId: MINE });
  beforeEach(() => {
    fetchSpaceTypes.mockResolvedValue(
      new Map([
        [STRANGER, 'PERSONAL'],
        [FAR, 'DAO'],
      ])
    );
  });

  it.each([
    ['owns the domain', at(FAR, 'https://www.reuters.com'), 'https://uk.reuters.com/a', true],
    ['owns another domain', at(FAR, 'https://www.reuters.com'), 'https://evil.example/a', false],
    ['only looks like the domain', at(FAR, 'reuters.com'), 'https://notreuters.com/a', false],
    ['has no website but is the domain', at(FAR, null), 'https://www.reuters.com/a', true],
    ['has no website and is not the domain', at(FAR, null), 'https://evil.example/a', false],
  ])('a publisher that %s', async (_name, values, url, linked) => {
    answer({ entities: [publisher(S1, values)] });
    expect((await find(url)) !== null).toBe(linked);
  });

  const site = 'https://www.reuters.com';
  it.each([
    ["never one only in a stranger's personal space", [publisher(S1, at(STRANGER, site))], null],
    ['nor one named there alone', [publisher(S1, at(STRANGER, null))], null],
    ['nor one in a space of unknown type', [publisher(S1, at(UNKNOWN, site))], null],
    [
      "a public one over a stranger's",
      [publisher(S1, at(STRANGER, site)), publisher(S2, at(FAR, site))],
      { id: S2, spaceId: FAR },
    ],
    [
      'one in both, opened in the public space',
      [publisher(S1, at(STRANGER, site), at(FAR, site))],
      { id: S1, spaceId: FAR },
    ],
    [
      "a stranger's website on a public publisher proves nothing",
      [publisher(S1, at(FAR, 'https://other.example'), at(STRANGER, site))],
      null,
    ],
    [
      "nor does it unseat the public one's own proof",
      [publisher(S1, at(FAR, null), at(STRANGER, 'https://evil.example'))],
      { id: S1, spaceId: FAR },
    ],
    [
      "the viewer's over a public one",
      [publisher(S1, at(FAR, site)), publisher(S2, at(MINE, site))],
      { id: S2, spaceId: MINE },
    ],
    [
      "the page space's over the viewer's",
      [publisher(S1, at(MINE, site)), publisher(S2, at(PAGE_SPACE, site))],
      { id: S2, spaceId: PAGE_SPACE },
    ],
  ])('%s', async (_name, entities, expected) => {
    answer({ entities });
    const found = await find();
    if (expected) expect(found).toMatchObject(expected);
    else expect(found).toBeNull();
  });

  it('is best effort', async () => {
    expect(await find(undefined, null)).toBeNull();
    answer({ entities: [publisher(S1, at(FAR, site))] });
    fetchSpaceTypes.mockRejectedValue(new Error('down'));
    expect(await find()).toBeNull();
    graphql.mockReturnValue(Effect.fail(new Error('down')));
    expect(await find()).toBeNull();
  });
});

describe('findReusableSource', () => {
  it('is null for a link nobody has published, after one query', async () => {
    answer({});
    expect(await findReusableSource({ url, viewerSpaceId: MINE })).toBeNull();
    expect(graphql).toHaveBeenCalledTimes(1);
  });
  it("prefers the viewer's own copy, then a public one", async () => {
    answer({ values: [value(S1, FAR), value(S2, MINE)] });
    expect(await findReusableSource({ url, viewerSpaceId: MINE })).toMatchObject({ id: S2, spaceId: MINE });
    answer({ values: [value(S1, FAR)] });
    expect(await findReusableSource({ url, viewerSpaceId: MINE })).toMatchObject({ id: S1, spaceId: FAR });
  });
  it("never reuses a stranger's personal-space copy", async () => {
    answer({ values: [value(S1, STRANGER)] });
    expect(await findReusableSource({ url, viewerSpaceId: MINE })).toBeNull();
  });
});
