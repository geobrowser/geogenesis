import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FULLSCREEN_QUEUE_LIMIT,
  FULLSCREEN_RETURN_MAX_AGE_MS,
  appendQueueEntries,
  noteFullscreenDebate,
  ownHistoryState,
  queueEntriesForClick,
  queueFrom,
  readFullscreenQueue,
  tagFullscreenHistoryEntry,
  takeFullscreenReturn,
  withFullscreenQueue,
  writeFullscreenQueue,
} from './fullscreen-queue';

const entries = [
  { debateId: 'aaaa1111', spaceId: 's1' },
  { debateId: 'bbbb2222', spaceId: 's2' },
  { debateId: 'cccc3333', spaceId: 's1' },
];

function record(overrides: Partial<Parameters<typeof writeFullscreenQueue>[0]> = {}) {
  return { source: 'explore' as const, returnHref: '/explore', feed: null, entries, ...overrides };
}

function writeAndRead(list: typeof entries) {
  return readFullscreenQueue(writeFullscreenQueue(record({ entries: list })))!.entries;
}

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('fullscreen queue records', () => {
  it('reads back what a click recorded, by its nonce', () => {
    const nonce = writeFullscreenQueue(record());
    expect(nonce).toMatch(/^[0-9a-z]+$/);
    expect(readFullscreenQueue(nonce)).toMatchObject({ entries, returnHref: '/explore', lastDebateId: null });
    expect(readFullscreenQueue('someone-elses')).toBeNull();
    expect(readFullscreenQueue(null)).toBeNull();
  });

  it('records each debate once, where Explore showed it first (a repeat on a later page, or in another space)', () => {
    const repeated = [...entries, { debateId: 'AAAA1111', spaceId: 's3' }, { debateId: 'bbbb2222', spaceId: 's2' }];
    const nonce = writeFullscreenQueue(record({ entries: repeated }));
    expect(readFullscreenQueue(nonce)?.entries).toEqual(entries);
  });

  it(`keeps only the last ${FULLSCREEN_QUEUE_LIMIT}`, () => {
    const nonces = Array.from({ length: FULLSCREEN_QUEUE_LIMIT + 1 }, () => writeFullscreenQueue(record()));
    expect(readFullscreenQueue(nonces[0])).toBeNull();
    for (const nonce of nonces.slice(1)) expect(readFullscreenQueue(nonce)).not.toBeNull();
  });

  it('gives no nonce when storage refuses the write, so the link opens cold', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    expect(writeFullscreenQueue(record())).toBeNull();
  });

  it("reads back a claim page's record, which closes back to the claim page", () => {
    const nonce = writeFullscreenQueue(record({ source: 'claim', returnHref: '/space/s1/claim1?debate=aaaa1111' }));
    expect(readFullscreenQueue(nonce)).toMatchObject({
      source: 'claim',
      entries,
      returnHref: '/space/s1/claim1?debate=aaaa1111',
    });
  });

  it("keeps a claim page's Related debates' own pages, where Close lands on them", () => {
    const related = [entries[0]!, { ...entries[1]!, closeHref: '/space/s2/claim2?debate=bbbb2222' }];
    const nonce = writeFullscreenQueue(record({ source: 'claim', entries: related }));
    expect(readFullscreenQueue(nonce)?.entries).toEqual(related);
  });

  it('reads nothing from a corrupt or foreign value', () => {
    window.sessionStorage.setItem('geo:fs-queue', '{not json');
    expect(readFullscreenQueue('x')).toBeNull();
    window.sessionStorage.setItem('geo:fs-queue', JSON.stringify([{ nonce: 'x', entries: 'nope' }]));
    expect(readFullscreenQueue('x')).toBeNull();
    window.sessionStorage.setItem(
      'geo:fs-queue',
      JSON.stringify([{ ...record(), source: 'topic', nonce: 'x', createdAt: 1, lastDebateId: null, leftAt: null }])
    );
    expect(readFullscreenQueue('x')).toBeNull();
  });
});

describe('queue helpers', () => {
  it('starts the queue at the debate opened', () => {
    expect(queueFrom(entries, 'bbbb2222')).toEqual(entries.slice(1));
    expect(queueFrom(entries, 'dddd4444')).toBeNull();
  });

  it('starts at the copy clicked when Explore shows a debate twice, and walks on in the order shown', () => {
    // Explore: a, b, c, then a again in another space, then d. The reader clicks the second a.
    const shown = [...entries, { debateId: 'AAAA1111', spaceId: 's3' }, { debateId: 'dddd4444', spaceId: 's1' }];
    const clicked = queueEntriesForClick(shown, 'aaaa1111', 's3')!;
    const nonce = writeFullscreenQueue(record({ entries: clicked }));
    const queued = readFullscreenQueue(nonce)!.entries;
    expect(queueFrom(queued, 'aaaa1111')).toEqual([
      { debateId: 'AAAA1111', spaceId: 's3' },
      { debateId: 'dddd4444', spaceId: 's1' },
    ]);
    // The first copy clicked: everything after it, each once.
    expect(queueFrom(writeAndRead(queueEntriesForClick(shown, 'aaaa1111', 's1')!), 'aaaa1111')).toEqual([
      ...entries,
      { debateId: 'dddd4444', spaceId: 's1' },
    ]);
    expect(queueEntriesForClick(shown, 'aaaa1111', 's2')).toBeNull();
  });

  it('appends only debates not already queued, in order', () => {
    const next = appendQueueEntries(entries, [
      { debateId: 'cccc3333', spaceId: 's1' },
      { debateId: 'dddd4444', spaceId: 's3' },
      { debateId: 'dddd4444', spaceId: 's3' },
    ]);
    expect(next.map(entry => entry.debateId)).toEqual(['aaaa1111', 'bbbb2222', 'cccc3333', 'dddd4444']);
  });

  it('adds the queue to the full-screen href, keeping its other params', () => {
    expect(withFullscreenQueue('/space/s1/aaaa1111', 'n1')).toBe('/space/s1/aaaa1111?fq=n1');
    expect(withFullscreenQueue('/space/s1/aaaa1111?t=4', 'n1')).toBe('/space/s1/aaaa1111?t=4&fq=n1');
  });
});

describe('coming back to Explore', () => {
  it('hands back the debate last on screen once, and only soon after leaving', () => {
    const nonce = writeFullscreenQueue(record())!;
    noteFullscreenDebate(nonce, 'bbbb2222', 1_000);
    expect(takeFullscreenReturn('explore', 2_000)).toBe('bbbb2222');
    expect(takeFullscreenReturn('explore', 2_000)).toBeNull();

    noteFullscreenDebate(nonce, 'cccc3333', 1_000);
    expect(takeFullscreenReturn('explore', 1_000 + FULLSCREEN_RETURN_MAX_AGE_MS + 1)).toBeNull();
  });

  it("never hands Explore a debate left in a claim page's full screen", () => {
    const nonce = writeFullscreenQueue(record({ source: 'claim' }))!;
    noteFullscreenDebate(nonce, 'bbbb2222', 1_000);
    expect(takeFullscreenReturn('explore', 2_000)).toBeNull();
  });

  it('takes the queue left most recently', () => {
    const first = writeFullscreenQueue(record())!;
    const second = writeFullscreenQueue(record())!;
    noteFullscreenDebate(second, 'bbbb2222', 1_000);
    noteFullscreenDebate(first, 'cccc3333', 2_000);
    expect(takeFullscreenReturn('explore', 2_500)).toBe('cccc3333');
  });
});

describe('history marker', () => {
  it("passes on only our own keys, never Next's (its replaceState would skip syncing the route)", () => {
    window.history.replaceState({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: {}, geoFrom: 'explore' }, '');
    expect(ownHistoryState()).toEqual({ geoFrom: 'explore' });
  });

  it('tags the current entry without dropping what is there', () => {
    window.history.replaceState({ __NA: true, other: 1 }, '');
    tagFullscreenHistoryEntry({ geoFrom: 'explore', geoFromQueue: 'n1' });
    expect(window.history.state).toEqual({ __NA: true, other: 1, geoFrom: 'explore', geoFromQueue: 'n1' });
  });
});
