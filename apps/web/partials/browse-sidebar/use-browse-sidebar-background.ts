'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { useAtomValue, useSetAtom } from 'jotai';

import { browseSidebarDataQueryKey } from '~/core/browse/browse-sidebar-query';
import { browseSidebarQueryOptions } from '~/core/browse/browse-sidebar-query-options';
import type { BrowseSidebarData, BrowseSpaceRow } from '~/core/browse/fetch-browse-sidebar-data';
import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import {
  activeRequestedSpacesForOwner,
  reconcileRequestedSpaces,
  requestedMembershipSpacesAtom,
} from '~/core/state/requested-membership';
import { normId } from '~/core/utils/norm-id';
import { useAccountAddress } from '~/core/wallet/account-readiness';

export type BrowseSidebarBackground = {
  data: BrowseSidebarData | null;
  personalSpaceId: string | null;
  /** "Member of", with spaces requested this session shown as pending until the server has them. */
  memberOfRows: BrowseSpaceRow[];
};

/**
 * The sidebar's data and the work that rides on it, for whichever nav is mounted: `BrowseSidebar`
 * today, `LeftNav` with `exploreRedesign` on (GEO-3965). The nav mounts on every page, signed out
 * too, so this is what fills the cache `useCachedBrowseSidebarData` reads (space labels, the feed's
 * space options, lobbies), and what reconciles requested memberships. Both navs call it, so turning
 * the flag on loses none of that.
 */
export function useBrowseSidebarBackground(): BrowseSidebarBackground {
  const { personalSpaceId: personalSpaceIdFromHook } = usePersonalSpaceId();
  const walletAddress = useAccountAddress() ?? undefined;
  const queryClient = useQueryClient();
  const { data = null } = useQuery(
    browseSidebarQueryOptions({ personalSpaceId: personalSpaceIdFromHook, walletAddress })
  );
  const personalSpaceId = data?.personalSpaceId ?? personalSpaceIdFromHook;

  // Optimistic, persisted bridge: spaces requested this session (from anywhere)
  // show under "Member of" as "Membership pending" until the server-fetched data
  // reports them, which then wins via id dedup. Scoped to this account (never
  // leaks across accounts) and expired entries drop out.
  const allRequestedSpaces = useAtomValue(requestedMembershipSpacesAtom);
  const setRequestedSpaces = useSetAtom(requestedMembershipSpacesAtom);
  const requestedSpaces = React.useMemo(
    () => activeRequestedSpacesForOwner(allRequestedSpaces, personalSpaceId, Date.now(), walletAddress),
    [allRequestedSpaces, personalSpaceId, walletAddress]
  );

  const serverTrackedIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const row of data?.editorOf ?? []) ids.add(normId(row.id));
    for (const row of data?.memberOf ?? []) ids.add(normId(row.id));
    return ids;
  }, [data?.editorOf, data?.memberOf]);

  // Persist reconciliation: drop expired entries and this account's entries the
  // server now tracks (pending row, member, or editor) so localStorage self-cleans.
  React.useEffect(() => {
    setRequestedSpaces(prev =>
      reconcileRequestedSpaces(prev, personalSpaceId, serverTrackedIds, Date.now(), walletAddress)
    );
  }, [serverTrackedIds, setRequestedSpaces, personalSpaceId, walletAddress]);

  const memberOfRows = React.useMemo<BrowseSpaceRow[]>(() => {
    const base = data?.memberOf ?? [];
    if (requestedSpaces.length === 0) return base;
    const extras: BrowseSpaceRow[] = [];

    const seen = new Set<string>();
    for (const space of requestedSpaces) {
      const key = normId(space.id);
      if (serverTrackedIds.has(key) || seen.has(key)) continue;
      seen.add(key);
      extras.push({
        id: space.id,
        name: space.name ?? space.id.slice(0, 8),
        image: space.image ?? null,
        pendingLabel: 'Membership pending',
      });
    }
    return [...base, ...extras];
  }, [data?.memberOf, requestedSpaces, serverTrackedIds]);

  React.useEffect(() => {
    if (!data?.personalSpaceId) return;
    queryClient.setQueryData(browseSidebarDataQueryKey(data.personalSpaceId), data);
  }, [data, queryClient]);

  return { data, personalSpaceId, memberOfRows };
}
