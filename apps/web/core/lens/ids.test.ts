import { describe, expect, it } from 'vitest';

import { lensEntityId } from './ids';

describe('lensEntityId', () => {
  // The same vectors as the extension's tests/unit/flags.test.ts; change both together.
  it.each([
    ['AAAAAAAAAAAAAAAAAAAAAA', '786769fbde1754eaac4bad3d471414cd'],
    ['abcdefghijklmnopqrstuv_-', '92c32ca7e65853e096d67910c8d3add2'],
    ['0123456789abcdef0123456789abcdef', '4163d994690a55dfaa64031b02c4adf6'],
  ])('derives the flag id the extension derives for %s', (draftKey, flagId) => {
    expect(lensEntityId(draftKey, 'flag')).toBe(flagId);
  });
});
