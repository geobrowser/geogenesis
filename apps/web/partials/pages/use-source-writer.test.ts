import { act, renderHook } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_MARKDOC_SOURCE_BYTES } from '~/core/pages/ontology';

import { SOURCE_WRITE_DELAY_MS, useSourceWriter } from './use-source-writer';

type Props = { entityId: string; spaceId: string; stored: string; isEditing: boolean };

function setup(initial: Partial<Props> = {}) {
  const write = vi.fn();
  const props: Props = { entityId: 'e1', spaceId: 's1', stored: 'start', isEditing: true, ...initial };
  const hook = renderHook((p: Props) => useSourceWriter({ ...p, write }), { initialProps: props });
  return { write, hook, props };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useSourceWriter', () => {
  it('shows typing at once and writes it after a pause', () => {
    const { write, hook } = setup();
    act(() => hook.result.current.change('a'));
    act(() => hook.result.current.change('ab'));
    expect(hook.result.current.draft).toBe('ab');
    expect(write).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(SOURCE_WRITE_DELAY_MS));
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenLastCalledWith('e1', 's1', 'ab');
  });

  it('writes the last keystroke at once on blur (flush)', () => {
    const { write, hook } = setup();
    act(() => hook.result.current.change('typed'));
    act(() => hook.result.current.flush());
    expect(write).toHaveBeenLastCalledWith('e1', 's1', 'typed');
    act(() => vi.advanceTimersByTime(SOURCE_WRITE_DELAY_MS));
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('writes the last keystroke at once when edit mode is turned off', () => {
    const { write, hook, props } = setup();
    act(() => hook.result.current.change('typed then toggled'));
    hook.rerender({ ...props, isEditing: false });
    expect(write).toHaveBeenLastCalledWith('e1', 's1', 'typed then toggled');
  });

  it('writes the last keystroke at once on unmount', () => {
    const { write, hook } = setup();
    act(() => hook.result.current.change('typed then navigated'));
    hook.unmount();
    expect(write).toHaveBeenLastCalledWith('e1', 's1', 'typed then navigated');
  });

  it('writes to the entity that was edited when the entity changes, then shows the new one', () => {
    const { write, hook, props } = setup();
    act(() => hook.result.current.change('page one edit'));
    hook.rerender({ ...props, entityId: 'e2', stored: 'page two' });
    expect(write).toHaveBeenLastCalledWith('e1', 's1', 'page one edit');
    expect(hook.result.current.draft).toBe('page two');
  });

  it('writes to the space that was edited when the space changes', () => {
    const { write, hook, props } = setup();
    act(() => hook.result.current.change('space one edit'));
    hook.rerender({ ...props, spaceId: 's2', stored: '' });
    expect(write).toHaveBeenLastCalledWith('e1', 's1', 'space one edit');
  });

  it('refuses a source over the size limit and keeps the last one', () => {
    const { write, hook } = setup();
    act(() => hook.result.current.change('x'.repeat(MAX_MARKDOC_SOURCE_BYTES + 1)));
    expect(hook.result.current.tooLarge).toBe(true);
    expect(hook.result.current.draft).toBe('start');
    act(() => vi.advanceTimersByTime(SOURCE_WRITE_DELAY_MS));
    expect(write).not.toHaveBeenCalled();
  });

  it('does nothing on flush when nothing is pending', () => {
    const { write, hook, props } = setup();
    hook.rerender({ ...props, isEditing: false });
    hook.unmount();
    expect(write).not.toHaveBeenCalled();
  });
});
