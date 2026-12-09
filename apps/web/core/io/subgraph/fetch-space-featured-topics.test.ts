import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { FEATURED_TAG_ID, TAG_PROPERTY_ID, TOPIC_TYPE_ID } from '~/core/constants';

import {
  decodeSpaceFeaturedTopics,
  fetchSpaceFeaturedTopics,
  spaceFeaturedTopicsQuery,
} from './fetch-space-featured-topics';

const SPACE_ID = '89bd89bf28ff8a0963faf92a8c905e20';

const node = (id: string, name: string | null, ...createdAt: Array<string | null>) => ({
  id,
  name,
  relationsList: createdAt.map(time => ({ entity: { createdAt: time } })),
});

describe('spaceFeaturedTopicsQuery', () => {
  const query = spaceFeaturedTopicsQuery(SPACE_ID).replace(/\s+/g, ' ');

  it('asks only for Topic-typed entities', () => {
    // Featured is also on claims, news stories, cities and every new space's ranking blocks.
    expect(query).toContain(
      `{ typeId: { is: "${SystemIds.TYPES_PROPERTY}" }, toEntityId: { is: "${TOPIC_TYPE_ID}" } }`
    );
  });

  it('asks only for Featured tags published in this space, in the filter and in the tag times', () => {
    const featuredInSpace = `typeId: { is: "${TAG_PROPERTY_ID}" }, toEntityId: { is: "${FEATURED_TAG_ID}" }, spaceId: { is: "${SPACE_ID}" }`;

    expect(query).toContain(`{ relations: { some: { ${featuredInSpace} } } }`);
    expect(query).toContain(`relationsList(filter: { ${featuredInSpace} })`);
  });

  it('asks for the Name this space gave each topic, in the same request', () => {
    expect(query).toContain(
      `valuesList(filter: { spaceId: { is: "${SPACE_ID}" }, propertyId: { is: "${SystemIds.NAME_PROPERTY}" } }) { text }`
    );
  });
});

describe('decodeSpaceFeaturedTopics', () => {
  it('puts the newest tag first, then orders by name', () => {
    const topics = decodeSpaceFeaturedTopics([
      node('a', 'Iran War', '1776303998'),
      node('b', 'West Bank', '1785777490'),
      node('c', 'Israel-Lebanon war', '1787053801'),
      node('d', 'Human rights', '1785777490'),
    ]);

    expect(topics.map(topic => topic.name)).toEqual(['Israel-Lebanon war', 'Human rights', 'West Bank', 'Iran War']);
  });

  it('ranks a topic tagged twice by its newest tag', () => {
    const topics = decodeSpaceFeaturedTopics([node('a', 'Alpha', '200'), node('b', 'Developer tools', '100', '300')]);

    expect(topics.map(topic => topic.id)).toEqual(['b', 'a']);
  });

  it('puts a topic whose tag has no time last', () => {
    const topics = decodeSpaceFeaturedTopics([node('a', 'Alpha', null), node('b', 'Beta', '100')]);

    expect(topics.map(topic => topic.id)).toEqual(['b', 'a']);
  });

  it('shows each entity once, and each name once', () => {
    const topics = decodeSpaceFeaturedTopics([
      node('a', 'Trump administration', '300'),
      node('a', 'Trump administration', '200'),
      node('b', 'trump administration ', '100'),
      node('c', 'Tariffs', '50'),
    ]);

    expect(topics).toEqual([
      { id: 'a', name: 'Trump administration' },
      { id: 'c', name: 'Tariffs' },
    ]);
  });

  it('trims names and drops topics with no name to show', () => {
    const topics = decodeSpaceFeaturedTopics([
      node('a', 'Rising US-Cuba tensions ', '100'),
      node('b', '   ', '200'),
      node('c', null, '300'),
    ]);

    expect(topics).toEqual([{ id: 'a', name: 'Rising US-Cuba tensions' }]);
  });

  it('labels each topic with the name this space gave it, falling back to the graph name', () => {
    const topics = decodeSpaceFeaturedTopics([
      // The AI space calls "Venture capital funding" "AI Capital Surge" (with a trailing newline).
      { ...node('a', 'Venture capital funding', '300'), valuesList: [{ text: 'AI Capital Surge\n' }] },
      { ...node('b', 'Deep Learning', '200'), valuesList: [{ text: '' }, { text: 'Deep learning' }] },
      { ...node('c', 'Prompting', '100'), valuesList: [] },
      { ...node('d', 'Automation', '50'), valuesList: [{ text: '  ' }] },
    ]);

    expect(topics).toEqual([
      { id: 'a', name: 'AI Capital Surge' },
      { id: 'b', name: 'Deep learning' },
      { id: 'c', name: 'Prompting' },
      { id: 'd', name: 'Automation' },
    ]);
  });

  it('dedupes by the label shown, not the graph name', () => {
    const topics = decodeSpaceFeaturedTopics([
      { ...node('a', 'Venture capital funding', '300'), valuesList: [{ text: 'AI funding' }] },
      { ...node('b', 'AI funding', '200'), valuesList: [] },
      { ...node('c', 'Venture capital funding', '100'), valuesList: [] },
    ]);

    expect(topics).toEqual([
      { id: 'a', name: 'AI funding' },
      { id: 'c', name: 'Venture capital funding' },
    ]);
  });

  it('leaves out the space’s own topic', () => {
    const topics = decodeSpaceFeaturedTopics([node('self', 'World affairs', '100'), node('a', 'Iran War', '50')], {
      excludeTopicId: 'self',
    });

    expect(topics.map(topic => topic.id)).toEqual(['a']);
  });
});

describe('fetchSpaceFeaturedTopics', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const respond = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

  it('hands the caller’s signal to the request, so the homepage deadline cancels it', async () => {
    const fetch = vi.fn(async () =>
      respond({ data: { entitiesConnection: { nodes: [node('a', 'Iran War', '100')] } } })
    );
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();

    expect(await fetchSpaceFeaturedTopics(SPACE_ID, { signal: controller.signal })).toEqual([
      { id: 'a', name: 'Iran War' },
    ]);
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ signal: controller.signal }));
  });

  it('rethrows an abort as is, so the deadline is not reported as a failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        // What Node's fetch throws on abort (jsdom's DOMException is not an Error, so build it plainly).
        throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
      })
    );

    await expect(fetchSpaceFeaturedTopics(SPACE_ID)).rejects.toMatchObject({ _tag: 'AbortError' });
  });

  it('turns a GraphQL error into a failure the caller reports', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => respond({ data: null, errors: [{ message: 'boom' }] }))
    );

    await expect(fetchSpaceFeaturedTopics(SPACE_ID)).rejects.toThrow(
      `Failed to fetch featured topics for space ${SPACE_ID}`
    );
  });
});
