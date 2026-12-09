import { describe, expect, it } from 'vitest';

import { parsePageMetadata, toPublishedAt } from './page-metadata';

describe('parsePageMetadata', () => {
  it('resolves an article preview image, preferring OpenGraph and falling back to Twitter', () => {
    expect(
      parsePageMetadata(
        '<meta property="og:image" content="/cover.jpg?a=1&amp;b=2">',
        'https://publisher.example/news/a'
      ).imageUrl
    ).toBe('https://publisher.example/cover.jpg?a=1&b=2');
    expect(
      parsePageMetadata(
        '<meta property="og:image" content="javascript:alert(1)"><meta name="twitter:image" content="https://cdn.example/cover.jpg">',
        'https://publisher.example/a'
      ).imageUrl
    ).toBe('https://cdn.example/cover.jpg');
    expect(
      parsePageMetadata('<meta property="og:image" content="http://127.0.0.1/private">', 'https://publisher.example/a')
        .imageUrl
    ).toBeUndefined();
  });
  it('reads OpenGraph first', () => {
    expect(
      parsePageMetadata(`<html><head><title>Tab | Reuters</title>
        <meta content="Aid &amp; trade &#39;resume&#39; > today" property="og:title">
        <meta property=og:site_name content=Reuters />
        <meta property='article:published_time' content='2026-07-30T17:01:16+02:00'></head>`)
    ).toEqual({ title: "Aid & trade 'resume' > today", siteName: 'Reuters', publishedAt: '2026-07-30T15:01:16.000Z' });
  });

  it('falls back to JSON-LD in an @graph, preferring the article over the web page', () => {
    const graph = {
      '@graph': [
        { '@type': 'WebPage', name: 'Page', datePublished: '2020-01-01' },
        { '@type': ['NewsArticle'], headline: 'The story', datePublished: '2026-02-03', publisher: [{ name: 'AP' }] },
      ],
    };
    expect(parsePageMetadata(`<script type="application/ld+json">${JSON.stringify(graph)}</script>`)).toEqual({
      title: 'The story',
      siteName: 'AP',
      publishedAt: '2026-02-03T00:00:00.000Z',
    });
  });

  it('falls back to the title tag, and survives broken JSON-LD', () => {
    expect(
      parsePageMetadata('<script type="application/ld+json">{oops</script><title>\n Just\n a title </title>')
    ).toEqual({ title: 'Just a title', siteName: null, publishedAt: null });
  });

  it('ignores tags inside scripts, comments and SVG', () => {
    const html = `<!-- <meta property="og:title" content="comment"> --><script>'<meta property="og:title" content="js">'</script>
      <svg><title>Icon</title></svg><title>Real</title>`;
    expect(parsePageMetadata(html).title).toBe('Real');
  });

  it('drops markup-like and control text safely, and clamps', () => {
    const html = `<meta property="og:title" content="a&#0;‮b &lt;b&gt; ${'x'.repeat(400)}">`;
    const title = parsePageMetadata(html).title!;
    expect([...title]).toHaveLength(300);
    expect(title).not.toContain('‮');
    expect(title).toContain('<b>');
  });

  it.each([
    ['unclosed metas', '<meta '.repeat(500_000)],
    ['unclosed titles', '<title>'.repeat(430_000)],
    ['attribute soup', `<meta ${'a '.repeat(4_000)}>`.repeat(370)],
    ['unclosed comments', '<!--'.repeat(750_000)],
  ])('a hostile page (%s) is read quickly', (_name, html) => {
    const started = Date.now();
    parsePageMetadata(html);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('reads metadata at the end of a long page', () => {
    const ld = JSON.stringify({ '@type': 'Article', headline: 'Long', datePublished: '2003-08-24T19:45:30Z' });
    const html = `<title>Long</title>${'<p>text</p>'.repeat(200_000)}<script type="application/ld+json">${ld}</script>`;
    expect(parsePageMetadata(html).publishedAt).toBe('2003-08-24T19:45:30.000Z');
  });

  it.each(['date', 'dc.date', 'article:modified_time', 'datemodified'])('never dates a page by %s', name => {
    expect(parsePageMetadata(`<meta name="${name}" content="2026-11-18">`).publishedAt).toBeNull();
  });

  it('survives out-of-range character references', () => {
    expect(() => parsePageMetadata('<title>a&#99999999999;b</title>')).not.toThrow();
  });
});

describe('toPublishedAt', () => {
  const now = Date.parse('2026-11-30T12:00:00Z');
  it.each([
    ['2026-11-18', '2026-11-18T00:00:00.000Z'],
    ['2026-11-18T10:00:00+0100', '2026-11-18T09:00:00.000Z'],
    ['2026-11-18 10:00:00', '2026-11-18T10:00:00.000Z'],
  ])('%s', (raw, expected) => expect(toPublishedAt(raw, now)).toBe(expected));
  it.each(['2026-02-30', '2099-01-01', '1970-01-01', '03/04/2026', 'yesterday', '', null, 5])('refuses %j', raw =>
    expect(toPublishedAt(raw, now)).toBeNull()
  );
});
