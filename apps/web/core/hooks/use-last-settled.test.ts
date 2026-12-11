import { renderHook } from '@testing-library/react';

import { describe, expect, it } from 'vitest';

import { useLastSettledState } from './use-last-settled';

describe('useLastSettledState', () => {
  it.each([
    { state: 'never settled', steps: [{ value: [] as string[], settling: true }], value: [], settled: false },
    {
      state: 'settled to nothing, then settling again',
      steps: [
        { value: [] as string[], settling: false },
        { value: [], settling: true },
      ],
      value: [],
      settled: true,
    },
    {
      state: 'settled to rows, then settling again',
      steps: [
        { value: ['a'], settling: false },
        { value: [], settling: true },
      ],
      value: ['a'],
      settled: true,
    },
  ])('when $state: holds $value, settled $settled', ({ steps, value, settled }) => {
    const { result, rerender } = renderHook(
      ({ value: next, settling, key }) => useLastSettledState(next, settling, key),
      { initialProps: { ...steps[0], key: 's1' } }
    );
    for (const step of steps.slice(1)) rerender({ ...step, key: 's1' });
    expect(result.current).toEqual({ value, settled });
  });

  it('starts over as a first load when its key changes', () => {
    const { result, rerender } = renderHook(({ value, settling, key }) => useLastSettledState(value, settling, key), {
      initialProps: { value: ['a'], settling: false, key: 's1' },
    });
    rerender({ value: [], settling: true, key: 's2' });
    expect(result.current).toEqual({ value: [], settled: false });
  });
});
