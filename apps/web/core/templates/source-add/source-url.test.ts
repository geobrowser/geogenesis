import { describe, expect, it } from 'vitest';

import { cleanSourceUrl, isSameSourceUrl, sourceHostname } from './source-url';

describe('cleanSourceUrl', () => {
  it.each([
    ['example.com/a', 'https://example.com/a'],
    ['https://example.com/a?utm_source=x&id=3&fbclid=1#top', 'https://example.com/a?id=3'],
    ['https://app.example.com/#/story/1', 'https://app.example.com/#/story/1'],
    ['https://mobile.twitter.com/bob/status/12?s=20', 'https://x.com/bob/status/12'],
  ])('%s is published as %s', (input, expected) => expect(cleanSourceUrl(input)).toBe(expected));

  it.each([
    '',
    'ftp://example.com/a',
    'javascript:alert(1)',
    'https://u:p@example.com/',
    'http://localhost/a',
    'hello',
  ])('refuses %j', input => expect(cleanSourceUrl(input)).toBeNull());

  it('is stable, so a queued link parses back as itself', () => {
    const once = cleanSourceUrl('example.com/a b?utm_medium=x&q=1')!;
    expect(cleanSourceUrl(once)).toBe(once);
  });
});

describe('isSameSourceUrl', () => {
  it.each([
    ['http://www.example.com/a/', 'https://example.com/a'],
    ['https://twitter.com/bob/status/12', 'https://x.com/bob/status/12'],
    ['https://youtu.be/abcdefghijk', 'https://www.youtube.com/watch?v=abcdefghijk&t=30'],
  ])('%s is %s', (a, b) => expect(isSameSourceUrl(a, b) || isSameSourceUrl(b, a)).toBe(true));

  it.each([
    ['https://example.com/a', 'https://example.com/b'],
    ['https://example.com/a?id=1', 'https://example.com/a?id=2'],
    ['https://news.example.com/a', 'https://example.com/a'],
  ])('%s is not %s', (a, b) => expect(isSameSourceUrl(a, b)).toBe(false));
});

it('names an unread page by its host', () => expect(sourceHostname('https://www.bbc.co.uk/a')).toBe('bbc.co.uk'));
