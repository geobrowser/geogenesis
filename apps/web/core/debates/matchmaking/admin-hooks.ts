'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import * as React from 'react';

import { normId } from '~/core/utils/norm-id';

import {
  ADMIN_DEBATE_SCHEDULES_PAGE,
  type AdminScheduledDebater,
  adminScheduleOverlaps,
  createAdminScheduledDebate,
  listAdminDebateSchedules,
  sendAdminAvailabilityPrompt,
} from '../api';
import {
  debateQueryKeys,
  debateQueryNetworkOptions,
  invalidateAvailabilityReads,
  useGeoChatAuth,
  usePeerSchedule,
} from '../hooks';
import { type ScheduledDebateMinutes, slotPayload } from '../rooms/scheduling-hooks';

/**
 * Where the list stops paging. Far past today's debater count; past it, the dialog still finds
 * anyone by name through Geo search, and only their availability is unknown.
 */
const MAX_ADMIN_DEBATERS = 1000;

/** How far ahead New match offers times, matching the calendar's two weeks. */
export const ADMIN_MATCH_DAYS = 14;

/** How long a match New match books (GEO-3544): the usual half-hour, or a whole hour. */
export type AdminMatchMinutes = ScheduledDebateMinutes;

const adminKeys = {
  debaters: (accountKey: string | null) => ['debates', 'admin-debaters', accountKey] as const,
  overlap: (accountKey: string | null, of: string, other: string) =>
    ['debates', 'admin-overlap', of, other, accountKey] as const,
};

/**
 * Everyone who has saved availability, and each one's zone (GEO-2942). The set New match may pick
 * from, and where the calendar's cards get a debater's local time.
 */
export function useAdminDebaters(enabled: boolean) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  const query = useQuery({
    ...debateQueryNetworkOptions,
    queryKey: adminKeys.debaters(accountKey),
    queryFn: async ({ signal }): Promise<AdminScheduledDebater[]> => {
      const page = (offset: number) =>
        listAdminDebateSchedules(
          { limit: ADMIN_DEBATE_SCHEDULES_PAGE, offset },
          getPrivyIdentityToken,
          accountKey,
          signal
        );
      // The first page says how many there are; the rest are read side by side rather than in turn.
      const head = await page(0);
      const total = Math.min(head.total, MAX_ADMIN_DEBATERS);
      const offsets: number[] = [];
      for (let offset = ADMIN_DEBATE_SCHEDULES_PAGE; offset < total; offset += ADMIN_DEBATE_SCHEDULES_PAGE) {
        offsets.push(offset);
      }
      const rest = await Promise.all(offsets.map(page));
      return [head, ...rest].flatMap(response => response.debaters);
    },
    enabled: enabled && authenticated,
    staleTime: 60_000,
  });

  const timezoneByUser = React.useMemo(() => {
    const byUser = new Map<string, string>();
    for (const debater of query.data ?? []) {
      if (debater.timezone) byUser.set(normId(debater.user_id), debater.timezone);
    }
    return byUser;
  }, [query.data]);

  return { ...query, timezoneByUser };
}

/** The half-hours two debaters share over the next two weeks, measured from the first. */
export function useAdminPairOverlap(firstUserId: string | null, secondUserId: string | null) {
  const { accountKey, authenticated, getPrivyIdentityToken } = useGeoChatAuth();
  return useQuery({
    ...debateQueryNetworkOptions,
    queryKey: adminKeys.overlap(accountKey, firstUserId ?? '', secondUserId ?? ''),
    queryFn: ({ signal }) =>
      adminScheduleOverlaps(
        { of: firstUserId!, users: [secondUserId!], days: ADMIN_MATCH_DAYS },
        getPrivyIdentityToken,
        accountKey,
        signal
      ),
    enabled: authenticated && Boolean(firstUserId && secondUserId),
  });
}

/**
 * One debater's own free half-hours over the next two weeks (GEO-3231), so New match can draw each
 * person's availability beside the times they share.
 *
 * The peer week's own read, with the admin as the viewer: its `their_slots` is the other person's
 * whole fortnight, booked debates already taken out, and is never capped. The admin's own week only
 * annotates it, and is ignored. It refuses an admin's own id (a schedule cannot be matched against
 * itself), which reads here as an error for that one row.
 */
export function useAdminDebaterAvailability(userId: string | null) {
  return usePeerSchedule(userId, ADMIN_MATCH_DAYS);
}

export function useCreateAdminMatch() {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      firstUserId,
      secondUserId,
      start,
      minutes,
    }: {
      firstUserId: string;
      secondUserId: string;
      start: Date;
      minutes: AdminMatchMinutes;
    }) =>
      createAdminScheduledDebate(
        {
          first_user_id: firstUserId,
          second_user_id: secondUserId,
          ...slotPayload(start, minutes),
        },
        getPrivyIdentityToken,
        accountKey
      ),
    // The calendar draws the new match from its own list, so it has to read it again, and the dialog
    // stays pending until it has. The match is pending, which holds its time for both debaters
    // (GEO-3532), so their weeks go too.
    onSuccess: () => {
      invalidateAvailabilityReads(queryClient, accountKey);
      return queryClient.invalidateQueries({ queryKey: debateQueryKeys.adminScheduledDebatesRoot });
    },
  });
}

/** Asks someone to add availability; the answer says what became of the email (GEO-3228). */
export function useAdminAvailabilityPrompt() {
  const { accountKey, getPrivyIdentityToken } = useGeoChatAuth();
  return useMutation({
    mutationFn: (userId: string) => sendAdminAvailabilityPrompt(userId, getPrivyIdentityToken, accountKey),
  });
}
