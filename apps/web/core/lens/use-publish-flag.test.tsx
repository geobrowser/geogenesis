import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';

import * as React from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { personalSpaceIdQueryKey } from '~/core/hooks/use-personal-space-id';

import { testDraft } from './test-draft';
import { FlagSignedOutError, FlagSpaceNotReadyError, usePublishFlag } from './use-publish-flag';

const mocks = vi.hoisted(() => ({
  account: null as { account: { address: string }; sendUserOperation: () => Promise<string> } | null,
  publishFlag: vi.fn(),
}));

vi.mock('~/core/hooks/use-smart-account', () => ({ useSmartAccount: () => ({ smartAccount: null }) }));
vi.mock('~/core/hooks/cached-write-identity', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/hooks/cached-write-identity')>()),
  awaitSigningAccount: async () => mocks.account,
}));
vi.mock('./publish-flag', () => ({ publishFlag: mocks.publishFlag }));

const SIGNER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';

function setup() {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, publish: renderHook(() => usePublishFlag(), { wrapper }).result.current };
}

beforeEach(() => {
  mocks.account = { account: { address: SIGNER }, sendUserOperation: async () => '0x' };
  mocks.publishFlag.mockReset().mockResolvedValue({ id: 'f', spaceId: 's', replyTo: { entityId: 'e', spaceId: 's' } });
});

describe('usePublishFlag', () => {
  it('publishes to the personal space of the account that signs', async () => {
    const { queryClient, publish } = setup();
    queryClient.setQueryData(personalSpaceIdQueryKey(SIGNER), { isRegistered: true, personalSpaceId: 'a'.repeat(32) });
    queryClient.setQueryData(personalSpaceIdQueryKey(OTHER), { isRegistered: true, personalSpaceId: 'b'.repeat(32) });
    await publish(testDraft());
    expect(mocks.publishFlag).toHaveBeenCalledWith(testDraft(), 'a'.repeat(32), expect.anything());
  });

  it('refuses when the signing account has no registered personal space', async () => {
    const { queryClient, publish } = setup();
    queryClient.setQueryData(personalSpaceIdQueryKey(SIGNER), { isRegistered: false, personalSpaceId: null });
    await expect(publish(testDraft())).rejects.toBeInstanceOf(FlagSpaceNotReadyError);
    expect(mocks.publishFlag).not.toHaveBeenCalled();
  });

  it('refuses when signed out', async () => {
    mocks.account = null;
    const { publish } = setup();
    await expect(publish(testDraft())).rejects.toBeInstanceOf(FlagSignedOutError);
  });
});
