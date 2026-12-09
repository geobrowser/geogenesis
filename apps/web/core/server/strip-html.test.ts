import { describe, expect, it } from 'vitest';

import { stripHtml } from './strip-html';

describe('stripHtml', () => {
  it('strips tags and decodes core entities', () => {
    const input = '<p>hello &amp; goodbye &lt;world&gt;</p>';
    expect(stripHtml(input)).toBe('hello & goodbye <world>');
  });

  it('converts <br> variants to newlines', () => {
    expect(stripHtml('a<br>b<br/>c<BR />d')).toBe('a\nb\nc\nd');
  });

  it('decodes &quot; and &#39;', () => {
    expect(stripHtml('<p>&quot;hi&quot; she said &#39;hello&#39;</p>')).toBe('"hi" she said \'hello\'');
  });

  it('decodes common typographic named entities', () => {
    expect(stripHtml('<p>he said&hellip;</p>')).toBe('he said…');
    expect(stripHtml('<p>1990&ndash;2000 &mdash; an era</p>')).toBe('1990–2000 — an era');
    expect(stripHtml('<p>It&rsquo;s &lsquo;here&rsquo;</p>')).toBe('It’s ‘here’');
    expect(stripHtml('<p>&ldquo;quoted&rdquo;</p>')).toBe('“quoted”');
    expect(stripHtml('<p>&copy; 2026 &reg; &trade;</p>')).toBe('© 2026 ® ™');
  });

  it('replaces &nbsp; with a regular space', () => {
    expect(stripHtml('<p>a&nbsp;b</p>')).toBe('a b');
  });

  it('decodes numeric and hex character references', () => {
    expect(stripHtml('<p>It&#8217;s fine &#x2014; really</p>')).toBe('It’s fine — really');
    expect(stripHtml('<p>&#x2019;&#8216;</p>')).toBe('’‘');
  });

  it('leaves unknown entities intact rather than dropping them', () => {
    expect(stripHtml('<p>&zzz; and &#xZZ;</p>')).toBe('&zzz; and &#xZZ;');
  });

  it('preserves literal entity references when written as &amp;...', () => {
    // Single-pass decode: `&amp;lt;` is the literal "&lt;", not "<".
    expect(stripHtml('<p>&amp;lt;tag&amp;gt;</p>')).toBe('&lt;tag&gt;');
  });

  it('collapses runs of consecutive line breaks to a single newline', () => {
    // /\s+\n/g eats trailing whitespace including the preceding newlines.
    expect(stripHtml('a<br><br><br><br>b')).toBe('a\nb');
  });

  it('trims trailing whitespace before newlines', () => {
    expect(stripHtml('a   <br>b')).toBe('a\nb');
  });

  it('handles a realistic oEmbed blockquote', () => {
    const html =
      '<blockquote class="twitter-tweet"><p lang="en" dir="ltr">just setting up my twttr</p>&mdash; jack (@jack)</blockquote>';
    const out = stripHtml(html);
    expect(out).toContain('just setting up my twttr');
    expect(out).not.toContain('<');
    expect(out).not.toContain('>');
  });
});
