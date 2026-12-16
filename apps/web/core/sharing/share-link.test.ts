import { describe, expect, it } from 'vitest';

import { createShareLink, createTaggedShareLink, expandShareLink, parseShareLink } from './share-link';

const target = '4C81561D-1F95-4131-9CDD-DD20AB831BA2';
const space = 'c9f267dcb0d270718c2a3c45a64afd32';
const shareId = '22222222-2222-4222-8222-222222222222';

describe('share URLs', () => {
  it('copies a short code that expands to the tags the warehouse reads, keeping the destination', () => {
    const link = createShareLink(
      `https://geobrowser.io/space/${target}?modal=availability&via=share#week`,
      'availability',
      target,
      'copy_link',
      shareId
    );
    const url = new URL(link.url);
    expect([...url.searchParams.keys()]).toEqual(['modal', 'via', 'si']);
    expect(url.searchParams.get('si')).toBe('caIiIiIiIiQiKCIiIiIiIiIg');
    expect(url.hash).toBe('#week');
    expect(parseShareLink(url)).toEqual(link.attribution);
    expect(link.attribution?.share_content_id).toBe('4c81561d1f9541319cdddd20ab831ba2');

    const landing = new URL(expandShareLink(url)!);
    expect(landing.pathname).toBe(url.pathname);
    expect(landing.hash).toBe('#week');
    expect([...landing.searchParams.keys()]).toEqual([
      'modal',
      'via',
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_content',
    ]);
    expect(landing.searchParams.get('utm_source')).toBe('copy_link');
    expect(landing.searchParams.get('utm_content')).toBe(
      'v1:availability:4c81561d1f9541319cdddd20ab831ba2:22222222222242228222222222222222'
    );
    expect(parseShareLink(landing)).toEqual(link.attribution);
  });

  it('keeps a debate link well under half its old length', () => {
    const destination = `https://www.geobrowser.io/space/${space}/${target.replace(/-/g, '').toLowerCase()}`;
    const link = createShareLink(destination, 'debate', target, 'x', shareId);
    expect(link.url).toBe(`${destination}?si=xdIiIiIiIiQiKCIiIiIiIiIg`);
    expect(expandShareLink(link.url)!.length - link.url.length).toBeGreaterThan(100);
  });

  it.each([
    ['copy_link', 'lobby'],
    ['x', 'debate'],
    ['linkedin', 'availability'],
    ['reddit', 'debate'],
    ['native_share', 'lobby'],
  ] as const)('round trips %s / %s through the short code', (method, kind) => {
    const link = createShareLink(`https://geobrowser.io/debate/${target}`, kind, target, method);
    expect(parseShareLink(link.url)).toEqual(link.attribution);
    expect(parseShareLink(expandShareLink(link.url)!)).toEqual(link.attribution);
  });

  it('replaces a previous sender/campaign and preserves lobby semantics', () => {
    const link = createShareLink(
      `https://geobrowser.io/debate/${target}?via=lobby&si=old&utm_term=old-sharer&utm_source=old&utm_content=old&link_id=old&fbclid=old`,
      'lobby',
      target,
      'reddit',
      shareId
    );
    const url = new URL(link.url);
    expect([...url.searchParams.keys()]).toEqual(['via', 'si']);
    expect(link.url).not.toContain('old');
    expect(parseShareLink(url)?.method).toBe('reddit');
  });

  it('keeps the long tags when the destination does not end in the shared content', () => {
    const link = createShareLink('https://geobrowser.io/explore', 'debate', target, 'native_share', shareId);
    const params = new URL(link.url).searchParams;
    expect(params.has('si')).toBe(false);
    expect(params.get('utm_source')).toBe('native_share');
    expect(parseShareLink(link.url)).toEqual(link.attribution);
    expect(expandShareLink(link.url)).toBeNull();
  });

  it('still reads links shared in the long form', () => {
    const old = `https://geobrowser.io/debate/${target}?via=lobby&utm_source=x&utm_medium=share&utm_campaign=geo_share&utm_content=v1:lobby:4c81561d1f9541319cdddd20ab831ba2:22222222222242228222222222222222`;
    expect(parseShareLink(old)).toEqual({
      share_id: '22222222222242228222222222222222',
      share_content_type: 'lobby',
      share_content_id: '4c81561d1f9541319cdddd20ab831ba2',
      method: 'x',
    });
    expect(expandShareLink(old)).toBeNull();
  });

  it('generates a new share for each action and leaves invalid product targets usable', () => {
    const url = 'https://geobrowser.io/debate/example';
    expect(createShareLink(url, 'debate', target, 'x').attribution?.share_id).not.toBe(
      createShareLink(url, 'debate', target, 'x').attribution?.share_id
    );
    expect(createShareLink(url, 'debate', 'invalid', 'x')).toEqual({ url, attribution: null });
  });

  it.each([
    'zdIiIiIiIiQiKCIiIiIiIiIg',
    'xzIiIiIiIiQiKCIiIiIiIiIg',
    'xdIiIiIiIiQiIiIiIiIiIiI',
    'xdIiIiIiIiQiKCIiIiIiIiIgA',
    'xd!iIiIiIiQiKCIiIiIiIiIg',
    'xd',
  ])('ignores a malformed short code %s', code => {
    const url = `https://geobrowser.io/debate/${target}?si=${code}`;
    expect(parseShareLink(url)).toBeNull();
    expect(expandShareLink(url)).toBeNull();
  });

  it('ignores a short code on a path that does not end in an ID', () => {
    expect(expandShareLink('https://geobrowser.io/debate/example?si=xdIiIiIiIiQiKCIiIiIiIiIg')).toBeNull();
  });

  it.each([
    { utm_campaign: 'other' },
    { utm_medium: 'social' },
    { utm_source: 'invented' },
    { utm_content: `v2:debate:${target}:${shareId}` },
    { utm_content: `v1:poll:${target}:${shareId}` },
    { utm_content: `v1:debate:invalid:${shareId}` },
    { utm_content: `v1:debate:${target}:invalid` },
    { utm_content: `v1:debate:${target}:${shareId}:extra` },
    { utm_content: 'x'.repeat(501) },
  ])('ignores malformed or unrelated attribution %j', override => {
    const url = new URL(createShareLink('https://geobrowser.io/explore', 'debate', target, 'x', shareId).url);
    for (const [key, value] of Object.entries(override)) url.searchParams.set(key, value);
    expect(parseShareLink(url)).toBeNull();
  });
});

describe('graph explorer share links', () => {
  const CENTRE = '3689bd216406451a9e506e85d1e397d7';
  const TOPIC = '4ed3162278994f29bde7a6f7cf60e28e';
  const SHARE = '22222222222242228222222222222222';

  it('round-trips a short graph code and expands to v1:graph tags', () => {
    const link = createShareLink(
      `https://www.geobrowser.io/explore/graph/${CENTRE}?topic=${TOPIC}`,
      'graph',
      CENTRE,
      'native_share',
      SHARE
    );
    const url = new URL(link.url);
    expect(url.searchParams.get('si')?.slice(0, 2)).toBe('ng');
    expect(parseShareLink(link.url)).toEqual({
      share_id: SHARE,
      share_content_type: 'graph',
      share_content_id: CENTRE,
      method: 'native_share',
    });
    const expanded = new URL(expandShareLink(link.url)!);
    expect(expanded.searchParams.get('utm_content')).toBe(`v1:graph:${CENTRE}:${SHARE}`);
    expect(expanded.searchParams.get('topic')).toBe(TOPIC);
  });
});

describe('tagged share links for other sites (GEO-3695)', () => {
  it('always carries the long tags, even when the path ends in the content id', () => {
    const link = createTaggedShareLink(
      `https://debates.geobrowser.io/debate/${target}?utm_source=old&si=xx`,
      'debate',
      target,
      'reddit',
      shareId
    );
    const url = new URL(link.url);
    expect(url.searchParams.has('si')).toBe(false);
    expect(url.searchParams.get('utm_source')).toBe('reddit');
    expect(url.searchParams.get('utm_content')).toBe(
      `v1:debate:4c81561d1f9541319cdddd20ab831ba2:${shareId.replace(/-/g, '')}`
    );
    expect(parseShareLink(url)).toEqual(link.attribution);
    // Nothing to expand: the long form already is the landing URL.
    expect(expandShareLink(url)).toBeNull();
  });

  it('shares the plain destination when the ids are invalid', () => {
    const url = 'https://debates.geobrowser.io/debate/x';
    expect(createTaggedShareLink(url, 'debate', 'invalid', 'x')).toEqual({ url, attribution: null });
  });
});

describe('claim and topic share links (GEO-3968)', () => {
  const CLAIM = '3689bd216406451a9e506e85d1e397d7';
  const TOPIC = '4ed3162278994f29bde7a6f7cf60e28e';
  const SHARE = '22222222222242228222222222222222';

  it.each([
    ['claim', CLAIM, 'xc'],
    ['topic', TOPIC, 'xt'],
  ] as const)('shares a %s page in the short form and reads it back', (kind, id, prefix) => {
    const link = createShareLink(`https://www.geobrowser.io/space/${space}/${id}`, kind, id, 'x', SHARE);
    const url = new URL(link.url);
    expect(url.searchParams.get('si')?.slice(0, 2)).toBe(prefix);
    expect([...url.searchParams.keys()]).toEqual(['si']);
    expect(parseShareLink(link.url)).toEqual({
      share_id: SHARE,
      share_content_type: kind,
      share_content_id: id,
      method: 'x',
    });
    expect(new URL(expandShareLink(link.url)!).searchParams.get('utm_content')).toBe(`v1:${kind}:${id}:${SHARE}`);
  });

  it('keeps reading the kinds that came before', () => {
    const link = createShareLink(
      `https://www.geobrowser.io/space/${space}/${CLAIM}`,
      'debate',
      CLAIM,
      'copy_link',
      SHARE
    );
    expect(parseShareLink(link.url)?.share_content_type).toBe('debate');
  });
});
