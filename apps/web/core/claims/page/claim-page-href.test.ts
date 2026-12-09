import { describe, expect, it } from 'vitest';

import { claimPageHref } from './claim-page-href';

const SPACE = '11111111111111111111111111111111';
const CLAIM = 'cccccccccccccccccccccccccccccccc';

describe('claimPageHref', () => {
  it('is the claim route alone for a claim card', () => {
    expect(claimPageHref({ spaceId: SPACE, claimId: CLAIM })).toBe(`/space/${SPACE}/${CLAIM}`);
  });

  it('names the debate to lead with', () => {
    expect(claimPageHref({ spaceId: SPACE, claimId: CLAIM, debateId: 'd1' })).toBe(
      `/space/${SPACE}/${CLAIM}?debate=d1`
    );
  });

  it('adds the playing second, floored, and the return nonce', () => {
    const href = claimPageHref({ spaceId: SPACE, claimId: CLAIM, debateId: 'd1', startSec: 83.9, nonce: 'n1' });
    const url = new URL(href, 'https://geo.test');
    expect(url.pathname).toBe(`/space/${SPACE}/${CLAIM}`);
    expect(url.searchParams.get('debate')).toBe('d1');
    expect(url.searchParams.get('t')).toBe('83');
    expect(url.searchParams.get('rt')).toBe('n1');
  });

  it('keeps t=0 but drops a second that is not a position', () => {
    expect(new URL(claimPageHref({ spaceId: SPACE, claimId: CLAIM, startSec: 0 }), 'https://g.test').search).toBe(
      '?t=0'
    );
    for (const startSec of [null, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(claimPageHref({ spaceId: SPACE, claimId: CLAIM, startSec })).toBe(`/space/${SPACE}/${CLAIM}`);
    }
  });
});
