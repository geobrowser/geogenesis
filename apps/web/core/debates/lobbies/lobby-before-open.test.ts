import { describe, expect, it } from 'vitest';

import { beforeOpenNote } from './lobby-before-open';

/** GEO-4010. */
describe('beforeOpenNote', () => {
  const opensAt = new Date(2026, 9, 9, 18, 50).toISOString();
  const at = (minutesBefore: number) => Date.parse(opensAt) - minutesBefore * 60_000;

  it('says only hosts can get in, with when it opens', () => {
    const time = new Date(opensAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    expect(beforeOpenNote(opensAt, at(25))).toBe(`Only hosts can get in until it opens · Opens at ${time} · in 25 min`);
  });

  it('never counts down to "in 0 min": only hosts, without when, from opens_at on', () => {
    expect(beforeOpenNote(opensAt, at(0.5))).toMatch(/in 1 min$/);
    expect(beforeOpenNote(opensAt, at(0))).toBe('Only hosts can get in until it opens');
    expect(beforeOpenNote(opensAt, at(-2))).toBe('Only hosts can get in until it opens');
  });
});
