import { describe, expect, it } from 'vitest';

import { DRAFT_LIMITS, parseFlagDraft, parseStoredAnchor } from './draft';
import { lensEntityId } from './ids';
import { CLAIM, DRAFT_KEY, EXACT_ANCHOR, testDraft, testWire } from './test-draft';

const raw = (overrides: Record<string, unknown> = {}) => testWire(overrides);

describe('parseFlagDraft', () => {
  it('takes links up to 2,000 characters, as Sources "+" does', () => {
    const url = `https://a.example/${'a'.repeat(2000 - 'https://a.example/'.length)}`;
    expect(url).toHaveLength(2000);
    expect(parseFlagDraft(raw({ page: { url, title: '' }, sources: [url] }))).not.toBeNull();
  });

  it('keeps an exact-form anchor as sent: dashes, curly quotes, ligatures, NFC, block edges', () => {
    expect(parseFlagDraft(raw({ anchor: EXACT_ANCHOR }))!.anchor).toEqual(EXACT_ANCHOR);
    expect(parseStoredAnchor(EXACT_ANCHOR)).toEqual(EXACT_ANCHOR);
  });

  it('accepts a valid draft, with or without a claim', () => {
    expect(parseFlagDraft(raw())).toEqual(testDraft());
    expect(parseFlagDraft(raw({ claim: CLAIM }))).toEqual(testDraft({ claim: CLAIM }));
  });

  it('keeps only the fields it knows', () => {
    expect(parseFlagDraft(raw({ extra: '<script>' }))).not.toHaveProperty('extra');
  });

  it('derives the flag id from the draft key, never from the extension', () => {
    const draft = parseFlagDraft(raw({ flagId: '11111111111111111111111111111111' }))!;
    expect(draft.flagId).toBe(lensEntityId(DRAFT_KEY, 'flag'));
  });

  it('gives another draft key other ids', () => {
    expect(parseFlagDraft(raw({ draftKey: 'Zz3v9QpZr2Lw8aT1mNo7Rt' }))!.flagId).not.toBe(testDraft().flagId);
  });

  it('normalises source links and keeps one source per link', () => {
    const draft = parseFlagDraft(
      raw({
        sources: [
          'https://stats.example.org/wages?utm_source=x',
          'https://stats.example.org/wages#top',
          'https://other.example.org/a',
        ],
      })
    )!;
    expect(draft.sources).toEqual(['https://stats.example.org/wages', 'https://other.example.org/a']);
  });

  it.each([
    ['another version', { v: 2 }],
    ['an unknown label', { label: 'Support' }],
    ['a blank note', { note: '   ' }],
    ['a note over the limit', { note: 'a'.repeat(DRAFT_LIMITS.note + 1) }],
    ['no draft key', { draftKey: undefined }],
    ['a short draft key', { draftKey: 'abc' }],
    ['a draft key with other characters', { draftKey: 'Hk3v9QpZr2Lw8aT1mNo7R/' }],
    ['too many sources', { sources: Array.from({ length: 21 }, (_, i) => `https://a${i}.example`) }],
    ['a javascript: source', { sources: ['javascript:alert(1)'] }],
    ['a source with credentials', { sources: ['https://u:p@a.example'] }],
    ['a source that is not a string', { sources: [{ url: 'https://a.example' }] }],
    ['a page address over 2,000 characters', { page: { url: `https://a.example/${'a'.repeat(1990)}`, title: '' } }],
    ['a source over 2,000 characters', { sources: [`https://a.example/${'a'.repeat(1990)}`] }],
    ['a source link that can’t be normalised', { sources: ['https://intranet/wages'] }],
    ['a page link that can’t be normalised', { page: { url: 'https://intranet/wages', title: '' } }],
    ['a data: page', { page: { url: 'data:text/html,x', title: '' } }],
    ['a title over the limit', { page: { url: 'https://a.example', title: 'a'.repeat(DRAFT_LIMITS.title + 1) } }],
    ['a claim without a space', { claim: { entityId: CLAIM.entityId, name: 'x' } }],
    ['no anchor', { anchor: undefined }],
  ])('refuses %s', (_, overrides) => {
    expect(parseFlagDraft(raw(overrides))).toBeNull();
  });

  it('refuses things that are not drafts', () => {
    for (const value of [null, undefined, 'x', 1, [], [raw()]]) expect(parseFlagDraft(value)).toBeNull();
  });
});

describe('parseStoredAnchor', () => {
  const anchor = testDraft().anchor;

  it('accepts the extension’s StoredAnchor v1', () => {
    expect(parseStoredAnchor(JSON.parse(JSON.stringify(anchor)))).toEqual(anchor);
  });

  it.each([
    ['an empty quote', { quote: { text: ' ', raised: [] } }],
    ['an internal marker', { quote: { text: 'a\uFDD0b', raised: [] } }],
    ['a paragraph separator', { prefix: { text: 'a\u2029b', raised: [] } }],
    ['a span past the end', { quote: { text: 'abc', raised: [[1, 4, 'sup']] } }],
    ['an empty span', { quote: { text: 'abc', raised: [[1, 1, 'sup']] } }],
    [
      'overlapping spans',
      {
        quote: {
          text: 'abcdef',
          raised: [
            [0, 3, 'sup'],
            [2, 4, 'sub'],
          ],
        },
      },
    ],
    ['an unknown span kind', { quote: { text: 'abc', raised: [[0, 1, 'bold']] } }],
    ['a quote over the limit', { quote: { text: 'a'.repeat(DRAFT_LIMITS.quote + 1), raised: [] } }],
    ['context over the limit', { suffix: { text: 'a'.repeat(DRAFT_LIMITS.context + 1), raised: [] } }],
    ['another version', { v: 2 }],
  ])('refuses %s', (_, overrides) => {
    expect(parseStoredAnchor({ ...anchor, ...overrides })).toBeNull();
  });
});
