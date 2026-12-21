import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import type { BrowseSidebarData } from '~/core/browse/fetch-browse-sidebar-data';

import {
  TRENDING_COMPUTE_TIMEOUT_MS,
  type TrendingSourceItem,
  computeExploreTrendingTopics,
  rankTrendingTopics,
} from './explore-trending-topics';

const graphqlCalls = vi.hoisted(() => [] as { timeoutMs?: number }[]);

vi.mock('~/core/io/graphql-client', () => ({
  graphql: (args: { timeoutMs?: number }) => {
    graphqlCalls.push(args);
    return Effect.succeed([]);
  },
}));

const COVER = '34f535072e6b42c5a84443981a77cfa2';
const AVATAR = '1155befffad549b7a2e0da4777b8792c';
const FEATURED_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const FEATURED_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ELSEWHERE = 'cccccccccccccccccccccccccccccccc';

type TopicSpec = {
  id: string;
  name: string;
  spaceIds?: string[];
  names?: { spaceId: string; text: string }[];
  image?: { typeId: string; url: string; spaceId?: string }[];
};

function tagged(id: string, topics: TopicSpec[], tagSpace = FEATURED_A): TrendingSourceItem {
  return {
    id,
    relationsList: topics.map(topic => ({
      spaceId: tagSpace,
      toEntity: {
        id: topic.id,
        name: topic.name,
        spaceIds: topic.spaceIds ?? [FEATURED_A],
        names: topic.names,
        relationsList: (topic.image ?? []).map(image => ({
          spaceId: image.spaceId,
          typeId: image.typeId,
          toEntity: { valuesList: [{ text: image.url }] },
        })),
      },
    })),
  };
}

const rank = (items: TrendingSourceItem[], extra: Partial<Parameters<typeof rankTrendingTopics>[0]> = {}) =>
  rankTrendingTopics({ items, scopeSpaceIds: [FEATURED_A, FEATURED_B], featuredSpaceNames: [], ...extra });

describe('rankTrendingTopics', () => {
  it('orders topics by how many items carry them, ties to the first met in Best order', () => {
    const ai = { id: 'ai', name: 'AI' };
    const dating = { id: 'dating', name: 'Dating' };
    const war = { id: 'war', name: 'Wars & conflicts' };
    const topics = rank([tagged('1', [war]), tagged('2', [dating, ai]), tagged('3', [ai]), tagged('4', [dating])]);
    expect(topics.map(topic => topic.id)).toEqual(['dating', 'ai', 'war']);
  });

  it('counts a topic once per item, however often the item tags it', () => {
    const ai = { id: 'ai', name: 'AI' };
    const law = { id: 'law', name: 'Law' };
    const topics = rank([tagged('1', [ai, ai, ai]), tagged('2', [law]), tagged('3', [law])]);
    expect(topics.map(topic => topic.id)).toEqual(['law', 'ai']);
  });

  it('drops topics named like a featured space, and nameless ones', () => {
    const topics = rank(
      [
        tagged('1', [
          { id: 'crypto', name: ' crypto ' },
          { id: 'blank', name: '  ' },
          { id: 'ai', name: 'AI' },
        ]),
      ],
      { featuredSpaceNames: ['Crypto'] }
    );
    expect(topics.map(topic => topic.id)).toEqual(['ai']);
  });

  it('opens a topic in the first featured space it lives in, else its own space', () => {
    const topics = rank([
      tagged('1', [
        { id: 'both', name: 'Both', spaceIds: [ELSEWHERE, FEATURED_B, FEATURED_A] },
        { id: 'outside', name: 'Outside', spaceIds: [ELSEWHERE] },
      ]),
    ]);
    expect(topics.map(topic => topic.spaceId)).toEqual([FEATURED_A, ELSEWHERE]);
  });

  it('shows the name and image from the space the chip opens, not the bare name', () => {
    const [topic] = rank([
      tagged('1', [
        {
          id: 'f72abaf3',
          name: 'Relationship norms and culture',
          spaceIds: [ELSEWHERE, FEATURED_B],
          names: [
            { spaceId: ELSEWHERE, text: 'Relationship norms and culture' },
            { spaceId: FEATURED_B, text: 'Society and culture' },
          ],
          image: [
            { typeId: COVER, url: 'ipfs://elsewhere', spaceId: ELSEWHERE },
            { typeId: COVER, url: 'ipfs://featured-b', spaceId: FEATURED_B },
          ],
        },
      ]),
    ]);
    expect(topic).toMatchObject({ spaceId: FEATURED_B, name: 'Society and culture', imageUrl: 'ipfs://featured-b' });
  });

  it("opens a topic named only outside the scope in its home space, under that space's name", () => {
    const ROOT = 'a19c345ab9866679b001d7d2138d88a1';
    const [topic] = rank([
      tagged('1', [
        {
          id: 'out',
          name: 'Elsewhere name',
          // Held (cited) in a featured space, but named only outside it.
          spaceIds: [FEATURED_A, ELSEWHERE, ROOT],
          names: [
            { spaceId: ELSEWHERE, text: 'Elsewhere name' },
            { spaceId: ROOT, text: 'Root name' },
          ],
          image: [{ typeId: COVER, url: 'ipfs://elsewhere', spaceId: ELSEWHERE }],
        },
      ]),
    ]);
    expect(topic).toMatchObject({ spaceId: ROOT, name: 'Root name', imageUrl: null });
  });

  it('drops a topic by the name it shows in the space it opens', () => {
    const topics = rank(
      [
        tagged('1', [
          {
            id: 'x',
            name: 'Crypto',
            spaceIds: [FEATURED_A, ELSEWHERE],
            names: [
              { spaceId: FEATURED_A, text: 'Markets' },
              { spaceId: ELSEWHERE, text: 'Crypto' },
            ],
          },
        ]),
      ],
      { featuredSpaceNames: ['Crypto'] }
    );
    expect(topics.map(topic => topic.name)).toEqual(['Markets']);
  });

  it('prefers the cover over the avatar, and has no image when neither has a url', () => {
    const topics = rank([
      tagged('1', [
        {
          id: 'pic',
          name: 'Pic',
          image: [
            { typeId: AVATAR, url: 'ipfs://avatar' },
            { typeId: COVER, url: 'ipfs://cover' },
          ],
        },
        { id: 'plain', name: 'Plain', image: [{ typeId: COVER, url: '  ' }] },
      ]),
    ]);
    expect(topics.map(topic => topic.imageUrl)).toEqual(['ipfs://cover', null]);
  });

  it('serves five strips of chips, plus one for the topic card each strip leaves out', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `t${i}`, name: `Topic ${i}` }));
    expect(rank([tagged('1', many)])).toHaveLength(41);
  });

  it('survives missing relations and targets', () => {
    expect(rank([null, { id: '1' }, { id: '2', relationsList: [{ spaceId: null, toEntity: null }] }])).toEqual([]);
  });
});

describe('computeExploreTrendingTopics', () => {
  it('reads gaia under its own deadline, so a stuck read cannot hold the shared computation', async () => {
    const browse = { featured: [], editorOf: [], memberOf: [] } as unknown as BrowseSidebarData;
    await computeExploreTrendingTopics({ browse, scopeSpaceIds: [FEATURED_A] });
    expect(graphqlCalls).toHaveLength(1);
    expect(graphqlCalls[0]!.timeoutMs).toBe(TRENDING_COMPUTE_TIMEOUT_MS);
    expect(TRENDING_COMPUTE_TIMEOUT_MS).toBeGreaterThan(0);
  });
});
