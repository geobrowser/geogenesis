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

  it('sends and keys the Topics format on one sort, since the topic stream reads none', () => {
    const topics = (sort: 'new' | 'top' | 'best', time?: 'week') => ({
      sort,
      time,
      spaceId: 'a'.repeat(32),
      only: 'topics' as const,
    });
    expect(buildInsertsQuery(topics('top', 'week'), undefined)).toBe(buildInsertsQuery(topics('best'), undefined));
    expect(exploreInsertsQueryKey(topics('new'))).toEqual(exploreInsertsQueryKey(topics('best')));
    expect(exploreInsertsQueryKey(topics('top', 'week'))).toEqual(exploreInsertsQueryKey(topics('best')));
    // The mixed feed's claims still follow the sort.
    expect(buildInsertsQuery({ sort: 'new', time: undefined, spaceId: null }, undefined)).toBe('sort=new');
  });
});
