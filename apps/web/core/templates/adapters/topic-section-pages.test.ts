import { describe, expect, it } from 'vitest';

import {
  type TimelineEntry,
  holdShownTimeline,
  isPagedTailQueryKey,
  mergeViewerTimeline,
  nextTimelineFirst,
  orderSourceEntries,
  topicSectionKey,
} from './topic-section-pages';

const entry = (id: string, label = id) => ({ id, label });
const ids = (entries: readonly { id: string }[]) => entries.map(e => e.id);
const idOf = (e: { id: string }) => e.id;

describe('orderSourceEntries', () => {
  it('pins the viewer’s own first, then the first page and Stories, then later pages, each row once', () => {
    const out = orderSourceEntries({
      viewer: [entry('v1')],
      base: [entry('p1'), entry('p2'), entry('s1')],
      tail: [entry('s1'), entry('p3'), entry('v1'), entry('p4')],
      held: null,
      idOf,
    });
    expect(ids(out)).toEqual(['v1', 'p1', 'p2', 's1', 'p3', 'p4']);
  });

  it('once held, keeps the held rows in order with fresh data, holds arrivals back, still pins new viewer rows', () => {
    const held = [entry('v1'), entry('p1', 'old'), entry('p2'), entry('s1')];
    const out = orderSourceEntries({
      viewer: [entry('v2'), entry('v1')],
      base: [entry('p0'), entry('p1', 'renamed'), entry('s0'), entry('s1')],
      tail: [entry('p3'), entry('p0')],
      held,
      idOf,
    });
    // p2 dropped out of the refetched page: it keeps its last copy rather than vanish under the reader.
    expect(out.map(e => `${e.id}:${e.label}`)).toEqual([
      'v2:v2',
      'v1:v1',
      'p1:renamed',
      'p2:p2',
      's1:s1',
      'p3:p3',
      'p0:p0',
    ]);
  });

  it('matches ids in either spelling', () => {
    const out = orderSourceEntries({
      viewer: [],
      base: [entry('ABCDEF01-2345-6789-ABCD-EF0123456789')],
      tail: [entry('abcdef0123456789abcdef0123456789')],
      held: null,
      idOf,
    });
    expect(out).toHaveLength(1);
  });
});

describe('nextTimelineFirst', () => {
  it('doubles up to the ceiling, then adds the ceiling a click', () => {
    const steps = [8];
    while (steps.length < 8) steps.push(nextTimelineFirst(steps.at(-1)!));
    expect(steps).toEqual([8, 16, 32, 64, 128, 256, 384, 512]);
  });
});

const t = (id: string, date: string | null): TimelineEntry<string> => ({
  id,
  sortTs: date ? Date.parse(date) : null,
  item: id,
});

describe('mergeViewerTimeline', () => {
  const space = [t('a', '2026-11-30'), t('b', '2026-11-20'), t('c', '2026-11-10')];

  it('sorts a viewer event in when it falls inside the loaded range', () => {
    expect(ids(mergeViewerTimeline(space, [t('v', '2026-11-15')], true))).toEqual(['a', 'b', 'v', 'c']);
  });

  it('holds an older or undated viewer event while more is left, and adds it once nothing is', () => {
    const viewer = [t('old', '2026-01-01'), t('undated', null)];
    expect(ids(mergeViewerTimeline(space, viewer, true))).toEqual(['a', 'b', 'c']);
    expect(ids(mergeViewerTimeline(space, viewer, false))).toEqual(['a', 'b', 'c', 'old', 'undated']);
  });

  it('lists a viewer event the space also holds once', () => {
    expect(ids(mergeViewerTimeline(space, [t('b', '2026-11-20')], false))).toEqual(['a', 'b', 'c']);
  });
});

describe('holdShownTimeline', () => {
  const shown = [t('a', '2026-11-30'), t('b', '2026-11-20')];

  it('appends older rows after the shown ones and holds a newer arrival back', () => {
    const fresh = [t('new', '2026-12-01'), t('a', '2026-11-30'), t('b', '2026-11-20'), t('c', '2026-11-10')];
    expect(ids(holdShownTimeline(shown, fresh))).toEqual(['a', 'b', 'c']);
  });

  it('keeps a shown row the fresh read no longer has, and puts undated rows last', () => {
    const fresh = [t('a', '2026-11-30'), t('undated', null), t('c', '2026-11-10')];
    expect(ids(holdShownTimeline(shown, fresh))).toEqual(['a', 'b', 'c', 'undated']);
  });

  it('takes fresh data for a shown row by id', () => {
    const fresh = [{ ...t('a', '2026-11-30'), item: 'a, renamed' }, t('b', '2026-11-20')];
    expect(holdShownTimeline(shown, fresh).map(e => e.item)).toEqual(['a, renamed', 'b']);
  });
});

describe('keys', () => {
  it('names a section by its topic and spaces in one spelling', () => {
    expect(topicSectionKey('ABCDEF01-2345-6789-ABCD-EF0123456789', ['11111111-2222-3333-4444-555555555555'])).toBe(
      'abcdef0123456789abcdef0123456789|11111111222233334444555555555555'
    );
  });

  it('marks paged tails apart from first pages', () => {
    expect(isPagedTailQueryKey(['topic', 'coverage', 'x', 12, null, null, 'paged-tail', 'c'])).toBe(true);
    expect(isPagedTailQueryKey(['topic', 'coverage', 'x', 12, null, null])).toBe(false);
  });
});
