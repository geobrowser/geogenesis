import { describe, expect, it } from 'vitest';

import { cleanSourceUrl } from '~/core/templates/source-add/source-url';

import { lensPageAddress } from './page-address';

// The extension copies these vectors into its drift test: change them together.
const AT_CAP = `https://example.com/${'a'.repeat(2_000 - 'https://example.com/'.length)}`;
const OVER_CAP = `${AT_CAP}a`;

const LENS_PAGE_ADDRESS_VECTORS: Array<[input: string, expected: string | null]> = [
  ['https://news.example.com/story?id=7', 'https://news.example.com/story?id=7'],
  ['news.example.com/story', 'https://news.example.com/story'],
  ['  https://news.example.com/story  ', 'https://news.example.com/story'],
  ['HTTPS://News.Example.COM/Story', 'https://news.example.com/Story'],
  ['https://news.example.com/story?utm_source=x&id=7&fbclid=abc', 'https://news.example.com/story?id=7'],
  ['https://news.example.com/story?gclid=1&UTM_Medium=email', 'https://news.example.com/story'],
  ['https://news.example.com/story#section-2', 'https://news.example.com/story'],
  ['https://news.example.com/story?id=7#top', 'https://news.example.com/story?id=7'],
  ['https://app.example.com/#/posts/9', 'https://app.example.com/#/posts/9'],
  ['https://app.example.com/#!/posts/9', 'https://app.example.com/#!/posts/9'],
  ['https://x.com/GeoBrowser/status/1234567890', 'https://x.com/geobrowser/status/1234567890'],
  ['https://twitter.com/GeoBrowser/status/1234567890?s=20&t=abc', 'https://x.com/geobrowser/status/1234567890'],
  ['https://mobile.twitter.com/Geo_Browser/status/1234567890/photo/1', 'https://x.com/geo_browser/status/1234567890'],
  ['https://www.x.com/geobrowser/status/1234567890#reply', 'https://x.com/geobrowser/status/1234567890'],
  ['https://x.com/GeoBrowser', 'https://x.com/GeoBrowser'],
  [AT_CAP, AT_CAP],
  [OVER_CAP, null],
  ['ftp://example.com/file', null],
  ['https://user:pass@example.com/', null],
  ['https://localhost/page', null],
  ['', null],
];

describe('lensPageAddress', () => {
  it.each(LENS_PAGE_ADDRESS_VECTORS)('%j is stored as %j', (input, expected) =>
    expect(lensPageAddress(input)).toBe(expected)
  );

  it('is stable when applied again', () => {
    for (const [, expected] of LENS_PAGE_ADDRESS_VECTORS) {
      if (expected) expect(lensPageAddress(expected)).toBe(expected);
    }
  });

  it('leaves Sources "+" cleaning as it was', () => {
    expect(cleanSourceUrl('https://x.com/GeoBrowser/status/1234567890')).toBe(
      'https://x.com/GeoBrowser/status/1234567890'
    );
  });
});
