import { describe, expect, it } from 'vitest';

import {
  PUBLIC_BEST_FEED_PATH,
  PUBLIC_MIXED_BEST_FEED_PATH,
  exploreFeedSearch,
  parseExploreFeedSearch,
} from './explore-feed-params';
import { buildFeedQuery, exploreFeedQueryKey, exploreMixApplies } from './explore-feed-query';
import { buildInsertsQuery, exploreInsertsQueryKey } from './explore-inserts-query';

const input = {
  apiEndpoint: '/api/explore/feed',
  sort: 'best' as const,
  time: undefined,
  spaceIds: [],
  typeIds: undefined,
  topicIds: [],
  followedTopicIds: [],
  fixedParams: {},
};

describe('exploreFeedQueryKey', () => {
  it('is the old key with the mix off, so the flag-off cache is untouched', () => {
    expect(exploreFeedQueryKey(input, '0xabc')).toEqual([
      '/api/explore/feed',
      'best',
      undefined,
      '',
      null,
      '',
      '',
      '0xabc',
    ]);
  });

  it('adds `mix` just before the viewer, so a change of account is still told apart from a change of feed', () => {
    const key = exploreFeedQueryKey({ ...input, mix: true }, '0xabc');
    expect(key.at(-2)).toBe('mix');
    expect(key.at(-1)).toBe('0xabc');
  });

  it('carries the follows on For you only', () => {
    const key = exploreFeedQueryKey(
      { ...input, sort: 'for-you', followedTopicIds: ['t1', 't2'], pendingTopicFollows: true },
      null
    );
    expect(key).toEqual(['/api/explore/feed', 'for-you', undefined, '', null, '', '', 't1,t2', true, null]);
  });
});

describe('exploreFeedSearch', () => {
  it.each([
    { tab: null, sort: 'best' as const, time: null, format: 'all' as const },
    { tab: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', sort: 'top' as const, time: 'week' as const, format: 'clips' as const },
    { tab: null, sort: 'for-you' as const, time: null, format: 'topics' as const },
  ])('round-trips %j', params => {
    expect(parseExploreFeedSearch(exploreFeedSearch(params))).toEqual(params);
  });

  it('drops a range off Top and anything invalid', () => {
    expect(exploreFeedSearch({ tab: null, sort: 'new', time: 'week', format: 'all' })).toBe('sort=new');
    expect(parseExploreFeedSearch('tab=nope&sort=zzz&format=video&time=week')).toEqual({
      tab: null,
      sort: 'best',
      time: null,
      format: 'all',
    });
  });
});

describe('inserts request', () => {
  it('shares one cache and one URL between For you and Best, and keys Top on its range', () => {
    const params = { sort: 'for-you' as const, time: undefined, spaceId: null };
    expect(buildInsertsQuery(params, undefined)).toBe('sort=best');
    expect(exploreInsertsQueryKey(params)).toEqual(exploreInsertsQueryKey({ ...params, sort: 'best' }));
    expect(buildInsertsQuery({ sort: 'top', time: 'week', spaceId: 's' }, 'x1.s.12')).toBe(
      'sort=top&time=week&spaceIds=s&cursor=x1.s.12'
    );
  });
});

describe('debates only (GEO-3964)', () => {
  const params = { ...input, cursor: undefined };

  it('leaves every flag-off URL as it was', () => {
    expect(`/api/explore/feed?${buildFeedQuery({ ...params, anonymous: true })}`).toBe(PUBLIC_BEST_FEED_PATH);
    expect(buildFeedQuery(params)).toBe('sort=best');
    expect(buildFeedQuery({ ...params, cursor: 'c' })).toBe('sort=best&cursor=c');
  });

  it("builds the mix's public first page as exactly the URL the document preloads", () => {
    expect(`/api/explore/feed?${buildFeedQuery({ ...params, anonymous: true, debatesOnly: true })}`).toBe(
      PUBLIC_MIXED_BEST_FEED_PATH
    );
    expect(buildFeedQuery({ ...params, debatesOnly: true })).toBe('sort=best&debatesOnly=1');
    expect(buildFeedQuery({ ...params, anonymous: true, debatesOnly: true, cursor: 'c' })).not.toContain('public');
  });

  it('applies only with the flag on and nothing narrowed by the old menus', () => {
    expect(exploreMixApplies({ ...input, mix: true })).toBe(true);
    expect(exploreMixApplies({ ...input, mix: true, spaceIds: ['s'] })).toBe(true);
    expect(exploreMixApplies(input)).toBe(false);
    expect(exploreMixApplies({ ...input, mix: true, typeIds: ['t'] })).toBe(false);
    expect(exploreMixApplies({ ...input, mix: true, topicIds: ['t'] })).toBe(false);
    expect(exploreMixApplies({ ...input, mix: true, spaceIds: ['a', 'b'] })).toBe(false);
  });
});
