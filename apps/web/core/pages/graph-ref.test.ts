import { describe, expect, it } from 'vitest';

import { parseGraphLinkHref, resolveGraphLinkHref } from '~/core/utils/graph-link';

import { parseGraphRef, toGeoHref, toGraphHref } from './graph-ref';

const E = '0223cfba58724616889e091c83ae1a39';
const S = '41e851610e13a19441c4d980f2f2ce6b';
const P = 'eed38e74e67946bf8a42ea3e4f8fb5fb';

describe('parseGraphRef', () => {
  it.each([
    [`graph://${E}`, { kind: 'entity', id: E }],
    [`graph://${E}?s=${S}`, { kind: 'entity', id: E, space: S }],
    [`graph://claim/${E}`, { kind: 'claim', id: E }],
    [`graph://space/${S}`, { kind: 'space', id: S }],
    [`graph://fact/${E}/${P}`, { kind: 'fact', id: E, property: P }],
    [`graph://fact/${E}/${P}?s=${S}`, { kind: 'fact', id: E, property: P, space: S }],
    ['graph://new/acme-robotics', { kind: 'new', id: 'new:acme-robotics' }],
    [`geo:${E}@${S}`, { kind: 'entity', id: E, space: S }],
    [`geo:claim/${E}`, { kind: 'claim', id: E }],
    [`geo:space/${S}`, { kind: 'space', id: S }],
    [`geo:fact/${E}/${P}@${S}`, { kind: 'fact', id: E, property: P, space: S }],
    ['geo:new:acme-robotics', { kind: 'new', id: 'new:acme-robotics' }],
    [`${E}@${S}`, { kind: 'entity', id: E, space: S }],
    [`fact/${E}/${P}@${S}`, { kind: 'fact', id: E, property: P, space: S }],
  ])('parses %s', (href, expected) => {
    expect(parseGraphRef(href)).toEqual(expected);
  });

  it('normalizes dashed and uppercase ids', () => {
    expect(parseGraphRef('graph://0223CFBA-5872-4616-889E-091C83AE1A39')).toEqual({ kind: 'entity', id: E });
  });

  it('ignores a pin on a claim or space link', () => {
    expect(parseGraphRef(`graph://claim/${E}?s=${S}`)).toEqual({ kind: 'claim', id: E });
  });

  it.each([
    'graph://foo',
    `graph://${E}?s=bad`,
    'graph://claim/',
    `graph://fact/${E}`,
    `graph://fact/${E}/${P}/extra`,
    'graph://new/Acme Robotics',
    `graph://${E}/x`,
    'https://example.com',
    '',
    null,
  ])('rejects %s', href => {
    expect(parseGraphRef(href)).toBeNull();
  });

  it('round-trips through toGraphHref and toGeoHref', () => {
    for (const href of [
      `graph://${E}?s=${S}`,
      `graph://claim/${E}`,
      `graph://space/${S}`,
      `graph://fact/${E}/${P}?s=${S}`,
      'graph://new/acme',
    ]) {
      const ref = parseGraphRef(href)!;
      expect(toGraphHref(ref)).toBe(href);
      expect(parseGraphRef(toGeoHref(ref))).toEqual(ref);
    }
  });
});

describe('graph-link stays entity-only', () => {
  // Text blocks and the TipTap editor parse links with graph-link.ts; the new forms must not become
  // entity links there (GraphUrl.toEntityId would read `space/ID` as the "id").
  it.each([`graph://space/${S}`, `graph://claim/${E}`, `graph://fact/${E}/${P}`, 'graph://new/acme'])(
    'rejects %s',
    href => {
      expect(parseGraphLinkHref(href)).toBeNull();
      expect(resolveGraphLinkHref(href, S)).toBeNull();
    }
  );
});
