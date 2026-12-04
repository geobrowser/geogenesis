import { RevertedUserOperationError } from '@geogenesis/auth/account';

import { describe, expect, it, vi } from 'vitest';

import { readerLinkId } from './ids';
import { FlagOntologyNotReadyError, type PublishFlagDeps, publishFlag } from './publish-flag';
import { CLAIM, testDraft } from './test-draft';

const SPACE = '66666666666666666666666666666666';
const TX = { to: '0x00000000000000000000000000000000000000aa' as const, calldata: '0x1234' as const };

function deps(overrides: Partial<PublishFlagDeps> = {}) {
  return {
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
      replyTo: { entityId: readerLinkId(SPACE, 'page', testDraft().page.url), spaceId: SPACE },
    });
    expect(d.publishEdit).toHaveBeenCalledTimes(1);
    expect(vi.mocked(d.publishEdit).mock.calls[0]![0]).toMatchObject({
      name: 'Flag: The figure is for 20...',
      spaceId: SPACE,
    });
    expect(d.send).toHaveBeenCalledWith({ to: TX.to, data: TX.calldata });
  });

  it('replies to the claim when there is one', async () => {
    const result = await publishFlag(testDraft({ claim: CLAIM }), SPACE, deps());
    expect(result.replyTo).toEqual({ entityId: CLAIM.entityId, spaceId: CLAIM.spaceId });
  });

  it('takes nothing but the edit and the send: no address lookup before publishing', () => {
    expect(Object.keys(deps()).sort()).toEqual(['publishEdit', 'requireOntology', 'send']);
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
