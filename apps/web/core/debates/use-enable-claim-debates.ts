'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { useActionContext } from '~/core/action-context-provider';
import { useObservedMutation } from '~/core/hooks/use-observed-mutation';

import { joinDebateQueue } from './api';
import { invalidateDebatesOutsideRematchClaims, useGeoChatAuth } from './hooks';

/** What a viewer reads once they turned off debates on a claim with "Dismiss forever" (GEO-4007). */
export const CLAIM_DEBATES_OFF_COPY = 'You turned off debates on this claim.';
export const CLAIM_DEBATES_BACK_ON_COPY = 'You turned debates back on for this claim.';

export type EnableClaimDebatesVariables = {
  /** geo-chat's space for the claim (the claim row's `space_id`), not the page's. */
  spaceId: string;
  claimId: string;
};

/**
 * Turns the viewer's debates on a claim back on after "Dismiss forever" (GEO-4007). geo-chat's
 * `POST …/debate-queue` re-readies the viewer on the side they already hold, so other people can
 * request them again and they can send requests on the claim. It does not bring back the dismissed
 * request, and the person who sent it still can't re-request them on this claim (the same end state
 * as "Not now").
 *
 * Mutation-level callbacks, so the refresh still runs when the toast or card that pressed it has
 * unmounted by the time the response lands.
 */
export function useEnableClaimDebates() {
  const getContext = useActionContext('debate_matchmaking', 'claim', '');
  const queryClient = useQueryClient();
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();

  const mutation = useMutation({
    mutationFn: ({ spaceId, claimId }: EnableClaimDebatesVariables) =>
      joinDebateQueue(spaceId, claimId, getPrivyIdentityToken, accountKey),
    // Every readiness read (`readinessQueryPrefixes`) sits under 'debates', so this covers them all.
    onSuccess: () => void invalidateDebatesOutsideRematchClaims(queryClient),
  });
  return useObservedMutation(mutation, 'turn_on_claim_debates', ({ claimId }) =>
    getContext({ target_type: 'claim', target_id: claimId })
  );
}
