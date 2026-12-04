import { describe, expect, it } from 'vitest';

import { testDraft } from './test-draft';
import { type WindowEvent, type WindowState, initialWindowState, reduceWindow } from './window-state';

const FLAG = { id: testDraft().flagId, spaceId: 'space', replyTo: { entityId: 'e', spaceId: 's' } };
const run = (events: WindowEvent[], from: WindowState = initialWindowState) => events.reduce(reduceWindow, from);
const review = run([{ type: 'draft', draft: testDraft() }]);

describe('reduceWindow', () => {
  it('shows the draft, then publishes on confirm', () => {
    expect(review).toEqual({ kind: 'review', draft: testDraft(), phase: { kind: 'idle' } });
    const published = run(
      [
        { type: 'publish-pressed', spaceReady: true },
        { type: 'publish-succeeded', flag: FLAG },
      ],
      review
    );
    expect(published).toEqual({ kind: 'published', draft: testDraft(), flag: FLAG });
  });

  it('waits for the personal space when Publish is pressed before it exists', () => {
    const waiting = run([{ type: 'publish-pressed', spaceReady: false }], review);
    expect(waiting).toMatchObject({ phase: { kind: 'waiting-for-space' } });
    expect(run([{ type: 'space-ready' }], waiting)).toMatchObject({ phase: { kind: 'publishing' } });
  });

  it('lets a failed publish be tried again', () => {
    const failed = run(
      [
        { type: 'publish-pressed', spaceReady: true },
        { type: 'publish-failed', message: 'no' },
      ],
      review
    );
    expect(failed).toMatchObject({ phase: { kind: 'failed', message: 'no' } });
    expect(run([{ type: 'publish-pressed', spaceReady: true }], failed)).toMatchObject({
      phase: { kind: 'publishing' },
    });
  });

  it('ignores a second press while publishing', () => {
    const publishing = run([{ type: 'publish-pressed', spaceReady: true }], review);
    expect(run([{ type: 'publish-pressed', spaceReady: true }], publishing)).toBe(publishing);
  });

  it('cancels from review or waiting, but not mid-publish or once published', () => {
    expect(run([{ type: 'cancelled' }], review)).toEqual({ kind: 'cancelled' });
    const waiting = run([{ type: 'publish-pressed', spaceReady: false }], review);
    expect(run([{ type: 'cancelled' }], waiting)).toEqual({ kind: 'cancelled' });
    const publishing = run([{ type: 'publish-pressed', spaceReady: true }], review);
    expect(run([{ type: 'cancelled' }], publishing)).toBe(publishing);
    const published = run([{ type: 'publish-succeeded', flag: FLAG }], publishing);
    expect(run([{ type: 'cancelled' }], published)).toBe(published);
  });

  it('takes only one answer from the extension', () => {
    const invalid = run([{ type: 'invalid', reason: 'refused' }]);
    expect(run([{ type: 'draft', draft: testDraft() }], invalid)).toBe(invalid);
    expect(run([{ type: 'invalid', reason: 'malformed' }], review)).toBe(review);
  });

  it('ignores a publish result that arrives after the window left publishing', () => {
    const cancelled = run([{ type: 'cancelled' }], review);
    expect(run([{ type: 'publish-succeeded', flag: FLAG }], cancelled)).toBe(cancelled);
  });
});
