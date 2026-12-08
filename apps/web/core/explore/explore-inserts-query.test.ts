import { describe, expect, it } from 'vitest';

import { buildInsertsQuery, exploreInsertsQueryKey } from './explore-inserts-query';

describe('the Topics format’s inserts request', () => {
  it('asks for the topic stream alone and caches it apart from the mixed feed’s', () => {
    const mixed = { sort: 'best' as const, time: undefined, spaceId: null };
    const topics = { ...mixed, only: 'topics' as const };
    expect(buildInsertsQuery(topics, 'x1.-.22')).toBe('sort=best&only=topics&cursor=x1.-.22');
    expect(buildInsertsQuery(mixed, undefined)).toBe('sort=best');
    expect(exploreInsertsQueryKey(mixed)).toEqual(['explore-inserts', 'mix.1', 'best', null, null]);
    expect(exploreInsertsQueryKey(topics)).toEqual(['explore-inserts', 'mix.1', 'best', null, null, 'topics']);
  });
});
