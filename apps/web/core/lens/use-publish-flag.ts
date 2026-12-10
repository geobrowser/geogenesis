'use client';

import { useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { awaitSigningAccount, readCachedPersonalSpace } from '~/core/hooks/cached-write-identity';
import { useSmartAccount } from '~/core/hooks/use-smart-account';
import { geo } from '~/core/sdk/geo-client';

import type { FlagDraft } from './draft';
import { type PublishedFlag, publishFlag } from './publish-flag';

export class FlagSignedOutError extends Error {
  constructor() {
    super('Sign in to publish');
    this.name = 'FlagSignedOutError';
  }
}

export class FlagSpaceNotReadyError extends Error {
  constructor() {
    super('Your personal space is still being set up. Try again in a moment.');
    this.name = 'FlagSpaceNotReadyError';
  }
}

export class FlagSignerChangedError extends Error {
  constructor() {
    super('The signed-in account changed. Press Publish again.');
    this.name = 'FlagSignerChangedError';
  }
}

/** The signer and personal space the reader pressed Publish with, and bound with the extension. */
export type ConfirmedSigner = {
  signer: string;
  spaceId: string;
  /** Called just before the write starts: from then on the flag may land. */
  onAttempt: () => void;
};

/** Publishes a flag with the signed-in reader's smart account, to that account's personal space. */
export function usePublishFlag() {
  const { smartAccount } = useSmartAccount();
  const queryClient = useQueryClient();

  return React.useCallback(
    async (draft: FlagDraft, confirmed: ConfirmedSigner): Promise<PublishedFlag> => {
      const account = await awaitSigningAccount(smartAccount);
      if (!account) throw new FlagSignedOutError();
      // The signer's own space, as use-create-comment reads it, so author and space always match.
      const { personalSpaceId, isRegistered } = readCachedPersonalSpace(queryClient, account.account.address);
      if (!personalSpaceId || !isRegistered) throw new FlagSpaceNotReadyError();
      // Only the account and space the reader confirmed, and the extension bound, may write.
      if (
        account.account.address.toLowerCase() !== confirmed.signer.toLowerCase() ||
        personalSpaceId !== confirmed.spaceId
      )
        throw new FlagSignerChangedError();

      return publishFlag(draft, personalSpaceId, {
        onAttempt: confirmed.onAttempt,
        publishEdit: ({ name, spaceId, ops }) =>
          geo.personalSpaces.publishEdit({ name, spaceId, ops, author: spaceId }),
        send: call => account.sendUserOperation({ calls: [{ to: call.to, value: 0n, data: call.data }] }),
      });
    },
    [smartAccount, queryClient]
  );
}
