import { RevertedUserOperationError } from '@geogenesis/auth/account';

import { describe, expect, it, vi } from 'vitest';

import { FlagOntologyNotReadyError, type PublishFlagDeps, publishFlag } from './publish-flag';
import { CLAIM, testDraft } from './test-draft';

const SPACE = '66666666666666666666666666666666';
const TX = { to: '0x00000000000000000000000000000000000000aa' as const, calldata: '0x1234' as const };

function deps(overrides: Partial<PublishFlagDeps> = {}) {
  return {
    findSource: vi.fn(async () => null),
    publishEdit: vi.fn(async () => TX),
    send: vi.fn(async () => '0xhash'),
    requireOntology: false,
    ...overrides,
  } satisfies PublishFlagDeps;
}

describe('publishFlag', () => {
  it('refuses while the flag properties are placeholders', async () => {
    const d = deps({ requireOntology: true });
    await expect(publishFlag(testDraft(), SPACE, d)).rejects.toBeInstanceOf(FlagOntologyNotReadyError);
    expect(d.publishEdit).not.toHaveBeenCalled();
  });

  it('publishes one edit to the personal space and sends it', async () => {
    const d = deps();
    const result = await publishFlag(testDraft(), SPACE, d);

    expect(result).toEqual({
      id: testDraft().flagId,
      spaceId: SPACE,
      replyTo: { entityId: testDraft().page.entityId, spaceId: SPACE },
    });
    expect(d.publishEdit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.publishEdit).mock.calls[0]![0]).toMatchObject({
      name: 'Flag: The figure is for 20...',
      spaceId: SPACE,
    });
    expect(d.send).toHaveBeenCalledWith({ to: TX.to, data: TX.calldata });
  });

  it('looks up the page and every source with no claim, and only the sources with one', async () => {
    const without = deps();
    await publishFlag(testDraft(), SPACE, without);
    expect(vi.mocked(without.findSource).mock.calls).toEqual([
      [testDraft().page.url, SPACE],
      [testDraft().sources[0]!.url, SPACE],
    ]);

    const withClaim = deps();
    const result = await publishFlag(testDraft({ claim: CLAIM }), SPACE, withClaim);
    expect(vi.mocked(withClaim.findSource).mock.calls).toEqual([[testDraft().sources[0]!.url, SPACE]]);
    expect(result.replyTo).toEqual({ entityId: CLAIM.entityId, spaceId: CLAIM.spaceId });
  });

  it('replies to the page’s existing Article when the graph has one', async () => {
    const existing = { entityId: '77777777777777777777777777777777', spaceId: '88888888888888888888888888888888' };
    const d = deps({ findSource: vi.fn(async (url: string) => (url === testDraft().page.url ? existing : null)) });
    expect((await publishFlag(testDraft(), SPACE, d)).replyTo).toEqual(existing);
  });

  it('publishes nothing when a lookup fails', async () => {
    const d = deps({
      findSource: vi.fn(async () => {
        throw new Error('graph down');
      }),
    });
    await expect(publishFlag(testDraft(), SPACE, d)).rejects.toThrow('graph down');
    expect(d.publishEdit).not.toHaveBeenCalled();
  });

  it('sends the same ops on a retry', async () => {
    const d = deps();
    await publishFlag(testDraft(), SPACE, d);
    await publishFlag(testDraft(), SPACE, d);
    const [first, second] = vi.mocked(d.publishEdit).mock.calls.map(([edit]) => edit.ops);
    expect(second).toEqual(first);
  });

  it('does not resend a reverted transaction', async () => {
    const d = deps({
      send: vi.fn(async () => {
        throw new RevertedUserOperationError(`0x${'ab'.repeat(32)}`);
      }),
    });
    await expect(publishFlag(testDraft(), SPACE, d)).rejects.toThrow('Transaction failed');
    expect(d.send).toHaveBeenCalledTimes(1);
  });
});
