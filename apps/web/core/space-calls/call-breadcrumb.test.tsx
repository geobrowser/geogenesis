import { describe, expect, it } from 'vitest';

import { callCrumbs } from './call-breadcrumb';

const SPACE = 'a'.repeat(32);
const SERIES = 'b'.repeat(32);
const call = (oneOff: boolean | null) => ({
  space_id: SPACE,
  space_name: 'Crypto',
  series: oneOff === null ? null : { series_id: SERIES, name: 'Community Call', one_off: oneOff },
});

describe('callCrumbs', () => {
  it('names the space, Calls, a recurring series and the date, linked', () => {
    expect(callCrumbs(call(false), '2026-10-21T16:00:00Z')).toEqual([
      { label: 'Crypto', href: `/space/${SPACE}` },
      { label: 'Calls', href: `/space/${SPACE}/calls` },
      { label: 'Community Call', href: `/space/${SPACE}/calls/series/${SERIES}` },
      { label: expect.stringMatching(/Oct 21/), href: null },
    ]);
  });

  it('leaves out a one-off series and an unknown date', () => {
    expect(callCrumbs(call(true), null).map(crumb => crumb.label)).toEqual(['Crypto', 'Calls']);
    expect(callCrumbs(call(null), '').map(crumb => crumb.label)).toEqual(['Crypto', 'Calls']);
  });

  it('keeps Calls and the series as text unlinked', () => {
    const crumbs = callCrumbs(call(false), '2026-10-21T16:00:00Z', { linked: false });
    expect(crumbs.map(crumb => crumb.href)).toEqual([`/space/${SPACE}`, null, null, null]);
  });
});
