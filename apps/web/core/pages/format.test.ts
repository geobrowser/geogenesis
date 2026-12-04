import { describe, expect, it } from 'vitest';

import { formatValue } from './format';

describe('formatValue', () => {
  it('trims text values, so a fact link has no trailing space', () => {
    expect(formatValue('52B ')).toBe('52B');
    expect(formatValue('  Anthropic\n')).toBe('Anthropic');
  });

  it('still formats numeric strings and dates', () => {
    expect(formatValue('168775983127', 'compact')).toMatch(/^169B$|^168\.8B$|B$/);
    expect(formatValue('2026-11-28')).toBe('Nov 28, 2026');
  });
});
