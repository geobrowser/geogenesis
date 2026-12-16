import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';

import * as React from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { personalSpaceIdQueryKey } from '~/core/hooks/use-personal-space-id';

import { testDraft } from './test-draft';
import { FlagSignedOutError, FlagSignerChangedError, FlagSpaceNotReadyError, usePublishFlag } from './use-publish-flag';

const mocks = vi.hoisted(() => ({
  account: null as { account: { address: string }; sendUserOperation: () => Promise<string> } | null,
  publishEdit: vi.fn(),
}));

vi.mock('~/core/hooks/use-smart-account', () => ({ useSmartAccount: () => ({ smartAccount: null }) }));
vi.mock('~/core/hooks/cached-write-identity', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/hooks/cached-write-identity')>()),
  awaitSigningAccount: async () => mocks.account,
}));
vi.mock('~/core/sdk/geo-client', () => ({ geo: { personalSpaces: { publishEdit: mocks.publishEdit } } }));
vi.mock('./ontology', async importOriginal => ({
  ...(await importOriginal<typeof import('./ontology')>()),
  LENS_ONTOLOGY_READY: true,
}));

const SIGNER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';

const expected = (over: Partial<{ signer: string; spaceId: string; onAttempt: () => void }> = {}) => ({
  signer: SIGNER,
  spaceId: 'a'.repeat(32),
  onAttempt: () => {},
  ...over,
});

function setup() {
  const queryClient = new QueryClient();
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, publish: renderHook(() => usePublishFlag(), { wrapper }).result.current };
}

beforeEach(() => {
  mocks.account = { account: { address: SIGNER }, sendUserOperation: async () => '0x' };
  mocks.publishEdit.mockReset().mockResolvedValue({ to: `0x${'a'.repeat(40)}`, calldata: '0x12' });
});

describe('usePublishFlag', () => {
  it('publishes to the personal space of the account that signs', async () => {
    const { queryClient, publish } = setup();
    queryClient.setQueryData(personalSpaceIdQueryKey(SIGNER), { isRegistered: true, personalSpaceId: 'a'.repeat(32) });
    queryClient.setQueryData(personalSpaceIdQueryKey(OTHER), { isRegistered: true, personalSpaceId: 'b'.repeat(32) });
    await publish(testDraft(), expected());
    expect(mocks.publishEdit.mock.calls[0]![0]).toMatchObject({ spaceId: 'a'.repeat(32), author: 'a'.repeat(32) });
  });

  it('publishes identical ops on a retry, whatever else the cache holds, and fetches nothing', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const { queryClient, publish } = setup();
    queryClient.setQueryData(personalSpaceIdQueryKey(SIGNER), { isRegistered: true, personalSpaceId: 'a'.repeat(32) });
    await publish(testDraft(), expected());
    queryClient.setQueryData(personalSpaceIdQueryKey(OTHER), { isRegistered: true, personalSpaceId: 'b'.repeat(32) });
    queryClient.setQueryData(['personal-space-id', undefined], { isRegistered: true, personalSpaceId: 'c'.repeat(32) });
    await publish(testDraft(), expected());

    const [first, second] = mocks.publishEdit.mock.calls.map(([edit]) => edit as { ops: unknown[]; spaceId: string });
    expect(second).toEqual(first);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('refuses when the signing account has no registered personal space', async () => {
    const { queryClient, publish } = setup();
    queryClient.setQueryData(personalSpaceIdQueryKey(SIGNER), { isRegistered: false, personalSpaceId: null });
    await expect(publish(testDraft(), expected())).rejects.toBeInstanceOf(FlagSpaceNotReadyError);
    expect(mocks.publishEdit).not.toHaveBeenCalled();
  });

  it('writes nothing when the signer isn’t the one the reader confirmed with', async () => {
    const { queryClient, publish } = setup();
    queryClient.setQueryData(personalSpaceIdQueryKey(SIGNER), { isRegistered: true, personalSpaceId: 'a'.repeat(32) });
    const onAttempt = vi.fn();
    await expect(publish(testDraft(), expected({ signer: OTHER, onAttempt }))).rejects.toBeInstanceOf(
      FlagSignerChangedError
    );
    await expect(publish(testDraft(), expected({ spaceId: 'b'.repeat(32), onAttempt }))).rejects.toBeInstanceOf(
      FlagSignerChangedError
    );
    expect(mocks.publishEdit).not.toHaveBeenCalled();
    expect(onAttempt).not.toHaveBeenCalled();
  });

  it('says when it starts a write', async () => {
    const { queryClient, publish } = setup();
    queryClient.setQueryData(personalSpaceIdQueryKey(SIGNER), { isRegistered: true, personalSpaceId: 'a'.repeat(32) });
    const onAttempt = vi.fn();
    await publish(testDraft(), expected({ onAttempt }));
    expect(onAttempt).toHaveBeenCalledTimes(1);
  });

  it('refuses when signed out', async () => {
    mocks.account = null;
    const { publish } = setup();
    await expect(publish(testDraft(), expected())).rejects.toBeInstanceOf(FlagSignedOutError);
  });
});
