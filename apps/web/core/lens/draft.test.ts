import { describe, expect, it } from 'vitest';

import { DRAFT_LIMITS, parseFlagDraft, parseStoredAnchor } from './draft';
import { CLAIM, testDraft } from './test-draft';

const raw = (overrides: Record<string, unknown> = {}) => ({ ...JSON.parse(JSON.stringify(testDraft())), ...overrides });

describe('parseFlagDraft', () => {
  it('accepts a valid draft, with or without a claim', () => {
    expect(parseFlagDraft(raw())).toEqual(testDraft());
    expect(parseFlagDraft(raw({ claim: CLAIM }))).toEqual(testDraft({ claim: CLAIM }));
  });

  it('keeps only the fields it knows', () => {
    expect(parseFlagDraft(raw({ extra: '<script>' }))).not.toHaveProperty('extra');
  });

  it.each([
    ['another version', { v: 2 }],
    ['an unknown label', { label: 'Support' }],
    ['a blank note', { note: '   ' }],
    ['a note over the limit', { note: 'a'.repeat(DRAFT_LIMITS.note + 1) }],
    ['a flag id that is not a Geo id', { flagId: 'not-an-id' }],
    ['a dashed flag id', { flagId: '11111111-1111-1111-1111-111111111111' }],
    [
      'too many sources',
      {
        sources: Array.from({ length: 21 }, (_, i) => ({
          url: 'https://a.example',
          entityId: i.toString(16).padStart(32, 'a'),
        })),
      },
    ],
    [
      'a javascript: source',
      { sources: [{ url: 'javascript:alert(1)', entityId: '33333333333333333333333333333333' }] },
    ],
    [
      'a source with credentials',
      { sources: [{ url: 'https://u:p@a.example', entityId: '33333333333333333333333333333333' }] },
    ],
    ['a data: page', { page: { url: 'data:text/html,x', title: '', entityId: '22222222222222222222222222222222' } }],
    [
      'a title over the limit',
      {
        page: {
          url: 'https://a.example',
          title: 'a'.repeat(DRAFT_LIMITS.title + 1),
          entityId: '22222222222222222222222222222222',
        },
      },
    ],
    ['a reused id', { sources: [{ url: 'https://a.example', entityId: '11111111111111111111111111111111' }] }],
    ['a claim that is one of the minted ids', { claim: { ...CLAIM, entityId: '22222222222222222222222222222222' } }],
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
