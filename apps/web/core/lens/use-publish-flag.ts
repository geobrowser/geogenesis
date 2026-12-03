'use client';

import { useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { awaitSigningAccount, readCachedPersonalSpace } from '~/core/hooks/cached-write-identity';
import { useSmartAccount } from '~/core/hooks/use-smart-account';
import { geo } from '~/core/sdk/geo-client';
import { findReusableSource } from '~/core/templates/source-add/source-lookup';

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

/** Publishes a flag with the signed-in reader's smart account, to that account's personal space. */
export function usePublishFlag() {
  const { smartAccount } = useSmartAccount();
  const queryClient = useQueryClient();

  return React.useCallback(
    async (draft: FlagDraft): Promise<PublishedFlag> => {
      const account = await awaitSigningAccount(smartAccount);
      if (!account) throw new FlagSignedOutError();
      // The signer's own space, as use-create-comment reads it, so author and space always match.
      const { personalSpaceId, isRegistered } = readCachedPersonalSpace(queryClient, account.account.address);
      if (!personalSpaceId || !isRegistered) throw new FlagSpaceNotReadyError();

      return publishFlag(draft, personalSpaceId, {
        findSource: async (url, viewerSpaceId) => {
          const match = await findReusableSource({ url, viewerSpaceId });
          return match ? { entityId: match.id, spaceId: match.spaceId } : null;
        },
        publishEdit: ({ name, spaceId, ops }) =>
          geo.personalSpaces.publishEdit({ name, spaceId, ops, author: spaceId }),
        send: call => account.sendUserOperation({ calls: [{ to: call.to, value: 0n, data: call.data }] }),
      });
    },
    [smartAccount, queryClient]
  );
}
