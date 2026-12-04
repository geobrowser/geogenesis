import { describe, expect, it } from 'vitest';

import { testDraft } from './test-draft';
import { type WindowEvent, type WindowState, initialWindowState, reduceWindow } from './window-state';

const FLAG = { id: testDraft().flagId, spaceId: 'space', replyTo: { entityId: 'e', spaceId: 's' } };
const A = { signer: '0xa', spaceId: 'space-a' };
const run = (events: WindowEvent[], from: WindowState = initialWindowState) => events.reduce(reduceWindow, from);
const review = run([{ type: 'draft', draft: testDraft() }]);
const press = (spaceId: string | null = A.spaceId): WindowEvent => ({
  type: 'publish-pressed',
  signer: A.signer,
  spaceId,
});
const binding = run([press()], review);
const publishing = run([{ type: 'bound', ...A }], binding);

describe('reduceWindow', () => {
  it('binds the account, then publishes, on confirm', () => {
    expect(review).toEqual({ kind: 'review', draft: testDraft(), phase: { kind: 'idle' } });
    expect(binding).toMatchObject({ phase: { kind: 'binding', ...A } });
    expect(publishing).toMatchObject({ phase: { kind: 'publishing', ...A } });
    expect(run([{ type: 'publish-succeeded', flag: FLAG }], publishing)).toEqual({
      kind: 'published',
      draft: testDraft(),
      flag: FLAG,
    });
  });

  it('waits for the personal space, then binds it', () => {
    const waiting = run([press(null)], review);
    expect(waiting).toMatchObject({ phase: { kind: 'waiting-for-space', signer: A.signer } });
    expect(run([{ type: 'space-ready', spaceId: A.spaceId }], waiting)).toMatchObject({
      phase: { kind: 'binding', ...A },
    });
  });

  it('takes a binding only for the signer and space it was asked for', () => {
    expect(run([{ type: 'bound', signer: '0xb', spaceId: A.spaceId }], binding)).toBe(binding);
    expect(run([{ type: 'bound', signer: A.signer, spaceId: 'space-b' }], binding)).toBe(binding);
  });

  it('goes back to review when the signer changes before the write, needing a new press', () => {
    for (const before of [run([press(null)], review), binding, publishing]) {
      expect(run([{ type: 'signer-changed' }], before)).toMatchObject({ phase: { kind: 'idle' } });
    }
  });

  it('shows a refused binding and publishes nothing', () => {
    const refused = run([{ type: 'bind-failed', message: 'another account' }], binding);
    expect(refused).toMatchObject({ phase: { kind: 'failed', message: 'another account' } });
    expect(run([press()], refused)).toMatchObject({ phase: { kind: 'binding' } });
  });

  it('lets a failed publish be tried again', () => {
    const failed = run([{ type: 'publish-failed', message: 'no' }], publishing);
    expect(failed).toMatchObject({ phase: { kind: 'failed', message: 'no' } });
    expect(run([press()], failed)).toMatchObject({ phase: { kind: 'binding' } });
  });

  it('ignores a second press while binding or publishing', () => {
    expect(run([press()], binding)).toBe(binding);
    expect(run([press()], publishing)).toBe(publishing);
  });

  it('cancels before the write, but not mid-publish or once published, and keeps whether it was attempted', () => {
    expect(run([{ type: 'cancelled', attempted: false }], review)).toEqual({ kind: 'cancelled', attempted: false });
    expect(run([{ type: 'cancelled', attempted: false }], binding)).toMatchObject({ kind: 'cancelled' });
    expect(run([{ type: 'cancelled', attempted: true }], publishing)).toBe(publishing);
    const failed = run([{ type: 'publish-failed', message: 'no' }], publishing);
    expect(run([{ type: 'cancelled', attempted: true }], failed)).toEqual({ kind: 'cancelled', attempted: true });
    const published = run([{ type: 'publish-succeeded', flag: FLAG }], publishing);
    expect(run([{ type: 'cancelled', attempted: true }], published)).toBe(published);
  });

  it('takes only one answer from the extension', () => {
    const invalid = run([{ type: 'invalid', reason: 'refused' }]);
    expect(run([{ type: 'draft', draft: testDraft() }], invalid)).toBe(invalid);
    expect(run([{ type: 'invalid', reason: 'malformed' }], review)).toBe(review);
  });

  it('ignores a result that arrives after the window left that phase', () => {
    const cancelled = run([{ type: 'cancelled', attempted: false }], review);
    expect(run([{ type: 'publish-succeeded', flag: FLAG }], cancelled)).toBe(cancelled);
    expect(run([{ type: 'bound', ...A }], cancelled)).toBe(cancelled);
  });
});
