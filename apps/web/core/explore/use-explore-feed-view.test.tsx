import { act, renderHook } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ExplorePageSort } from './explore-feed-params';
import { readExploreFeedView, useExploreFeedView, writeExploreFeedSearch } from './use-explore-feed-view';

const TAB = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const SORTS: readonly ExplorePageSort[] = ['best', 'new', 'top'];

afterEach(() => {
  window.history.replaceState(null, '', '/explore');
  vi.restoreAllMocks();
});

describe('writeExploreFeedSearch', () => {
  it('rewrites the view keys and keeps everything else', () => {
    expect(
      writeExploreFeedSearch(
        '?entry=abc&tab=old&utm_source=x',
        { tab: TAB, sort: 'top', time: 'week', format: 'claims' },
        'best'
      )
    ).toBe(`?entry=abc&utm_source=x&tab=${TAB}&sort=top&time=week&format=claims`);
  });

  it('writes nothing for the opening view, so going back to it gives the plain URL', () => {
    expect(
      writeExploreFeedSearch(`?tab=${TAB}&sort=new`, { tab: null, sort: 'best', time: null, format: 'all' }, 'best')
    ).toBe('');
  });

  it('drops a range off Top', () => {
    expect(writeExploreFeedSearch('', { tab: null, sort: 'new', time: 'week', format: 'all' }, 'best')).toBe(
      '?sort=new'
    );
  });
});

describe('readExploreFeedView', () => {
  it('reads a sort the page does not offer as the opening sort', () => {
    expect(readExploreFeedView('?sort=for-you', 'best', SORTS).sort).toBe('best');
    expect(readExploreFeedView('?sort=for-you', 'best', ['for-you', ...SORTS]).sort).toBe('for-you');
  });

  it('opens on the fallback sort with no keys', () => {
    expect(readExploreFeedView('', 'for-you', ['for-you', ...SORTS])).toEqual({
      tab: null,
      sort: 'for-you',
      time: null,
      format: 'all',
    });
  });
});

describe('useExploreFeedView', () => {
  const render = (initialSearch = '', featuredTabIds: string[] | null = null) =>
    renderHook(
      ({ ids }) => useExploreFeedView({ initialSearch, fallbackSort: 'best', sortOptions: SORTS, featuredTabIds: ids }),
      { initialProps: { ids: featuredTabIds } }
    );

  it('lets the URL win over the server’s props on mount (Back after a replaceState)', () => {
    window.history.replaceState(null, '', `/explore?tab=${TAB}&sort=new`);
    const { result } = render('');
    expect(result.current[0]).toMatchObject({ tab: TAB, sort: 'new' });
  });

  it('renders the URL’s view from the first render, so the feed never mounts on the old props', () => {
    window.history.replaceState(null, '', `/explore?tab=${TAB}&sort=new`);
    const seen: (string | null)[] = [];
    renderHook(() => {
      const [view] = useExploreFeedView({
        initialSearch: 'sort=top',
        fallbackSort: 'best',
        sortOptions: SORTS,
        featuredTabIds: null,
      });
      seen.push(`${view.tab}:${view.sort}`);
      return view;
    });
    expect(seen[0]).toBe(`${TAB}:new`);
    expect(new Set(seen).size).toBe(1);
  });

  it('writes a change with replaceState, adding no history entry', () => {
    const push = vi.spyOn(window.history, 'pushState');
    const { result } = render('');
    const length = window.history.length;
    act(() => result.current[1]({ tab: TAB, sort: 'best', time: null, format: 'topics' }));
    expect(window.location.search).toBe(`?tab=${TAB}&sort=best&format=topics`);
    expect(window.history.length).toBe(length);
    expect(push).not.toHaveBeenCalled();
    expect(result.current[0]).toMatchObject({ tab: TAB, format: 'topics' });
  });

  it('reads the URL again on popstate', () => {
    const { result } = render('');
    window.history.replaceState(null, '', '/explore?sort=top&time=year');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(result.current[0]).toMatchObject({ sort: 'top', time: 'year' });
  });

  it('keeps a tab until the featured spaces are known, then reads one that is not featured as Featured', () => {
    window.history.replaceState(null, '', `/explore?tab=${OTHER}`);
    const { result, rerender } = render('');
    expect(result.current[0].tab).toBe(OTHER);
    rerender({ ids: [TAB] });
    expect(result.current[0].tab).toBeNull();
    expect(window.location.search).toBe('');
  });

  it('keeps a featured tab', () => {
    window.history.replaceState(null, '', `/explore?tab=${TAB}`);
    const { result, rerender } = render('');
    rerender({ ids: [TAB, OTHER] });
    expect(result.current[0].tab).toBe(TAB);
  });
});
