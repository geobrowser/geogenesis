import { describe, expect, it } from 'vitest';

import { type TrendingSourceItem, rankTrendingTopics } from './explore-trending-topics';

const COVER = '34f535072e6b42c5a84443981a77cfa2';
const AVATAR = '1155befffad549b7a2e0da4777b8792c';
const FEATURED_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const FEATURED_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ELSEWHERE = 'cccccccccccccccccccccccccccccccc';

type TopicSpec = { id: string; name: string; spaceIds?: string[]; image?: { typeId: string; url: string }[] };

function tagged(id: string, topics: TopicSpec[], tagSpace = FEATURED_A): TrendingSourceItem {
  return {
    id,
    relationsList: topics.map(topic => ({
      spaceId: tagSpace,
      toEntity: {
        id: topic.id,
        name: topic.name,
        spaceIds: topic.spaceIds ?? [FEATURED_A],
        relationsList: (topic.image ?? []).map(image => ({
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

  it('serves one more than the strip shows', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, name: `Topic ${i}` }));
    expect(rank([tagged('1', many)])).toHaveLength(9);
  });

  it('survives missing relations and targets', () => {
    expect(rank([null, { id: '1' }, { id: '2', relationsList: [{ spaceId: null, toEntity: null }] }])).toEqual([]);
  });
});
