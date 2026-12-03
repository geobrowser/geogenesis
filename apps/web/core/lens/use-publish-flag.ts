'use client';

import * as React from 'react';

import { awaitSigningAccount } from '~/core/hooks/cached-write-identity';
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

/** Publishes a flag with the signed-in reader's smart account, to the personal space given. */
export function usePublishFlag() {
  const { smartAccount } = useSmartAccount();

  return React.useCallback(
    async (draft: FlagDraft, personalSpaceId: string): Promise<PublishedFlag> => {
      const account = await awaitSigningAccount(smartAccount);
      if (!account) throw new FlagSignedOutError();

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
    [smartAccount]
  );
}
