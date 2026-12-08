'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import * as React from 'react';

import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import { ID } from '~/core/id';
import { profileDebateNavigationCount } from '~/core/profile/profile-debate-visibility';
import { hasRecordToShow } from '~/core/profile/profile-proposer';
import { liveSpaceCall } from '~/core/space-calls/api';
import { useSpaceCalls } from '~/core/space-calls/hooks';
import { spaceCallsTabPath } from '~/core/space-calls/routes';
import { spaceUnreadCount, unreadLabel } from '~/core/space-chat/channels';
import { useSpaceChatRooms } from '~/core/space-chat/hooks';
import { spaceChatTabPath } from '~/core/space-chat/routes';
import { useEditable } from '~/core/state/editable-store';
import { useDebugDebatesPageEnabled, useFeatureFlag } from '~/core/state/feature-flags';
import { useRelations, useValues } from '~/core/sync/use-store';
import { TabEntity } from '~/core/types';
import { Relation } from '~/core/types';
import { NavUtils, sortRelations } from '~/core/utils/utils';

import { TabGroup } from '~/design-system/tab-group';

import { EditableTabGroup, type SystemTab } from '~/partials/entity-page/editable-tab-group';

type SpaceTabsProps = {
  spaceId: string;
  entityId: string;
  initialTabRelations: Relation[];
  tabEntities: TabEntity[];
  typeIds: string[];
  /** Whether this space renders the person profile — see `buildSpaceTabs`. */
  isProfile: boolean;
  /** How much this person's record holds, for hiding empty tabs — see `buildSpaceTabs`. */
  personRecordCounts?: PersonRecordCounts;
  /** Whether the space's home entity is a Topic — see `buildSpaceTabs`. */
  isTopicSpace?: boolean;
};

type BuiltSpaceTab = {
  label: string;
  href: string;
  priority: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  /** Draws a rule before this tab, separating the space's own tabs from authored ones. */
  dividerBefore?: boolean;
  /** Only shown at the widths where the side rail is dropped. */
  onlyWhenNarrow?: boolean;
};

/** The record routes on a profile. Reachable only by their own tab — see the dedupe below. */
const PERSON_TAB_LABELS = ['Debates', 'Positions', 'Proposals', 'About'] as const;

/**
 * The About tab, defined once for both paths that draw it.
 *
 * The read-only path builds its tabs through `buildSpaceTabs`; the editable one
 * assembles its own. They each used to spell this out, and they drifted — the
 * editable copy lost `onlyWhenNarrow`, so an owner in edit mode on a wide screen
 * could click About and land on an empty column, because `about/page.tsx` hides
 * its body wherever the rail is showing. Three places have to agree about this
 * tab's width rule; one of them can at least be one value.
 */
function aboutTab(spaceId: string) {
  return { label: 'About', href: `/space/${spaceId}/about`, onlyWhenNarrow: true } as const;
}

type BuildSpaceTabsParams = {
  spaceId: string;
  overviewHref: string;
  dynamicTabs: Array<{ label: string; href: string }>;
  typeIds: string[];
  isDebugDebatesPageEnabled: boolean;
  /**
   * Whether this space renders the person profile (GEO-2859).
   *
   * Passed in rather than inferred from `PERSON_TYPE`, because the two are not
   * the same question. `isPersonProfileSpace` wants a `PERSONAL` space *and* a
   * person on it; a Person entity written into a DAO space satisfies the type
   * check and nothing else — and would have been handed Positions, Proposals
   * and About links whose route guards answer 404, while losing Governance and
   * Activity it should still have.
   */
  isProfile: boolean;
  /**
   * How much this person's record holds, for hiding the tabs that hold nothing
   * (GEO-2859).
   *
   * A tab leading to "No proposals yet" is a promise the profile cannot keep:
   * most people have never opened a proposal, so on most profiles it is a third
   * of the navigation spent on an empty room.
   *
   * **Undefined shows everything**, which is the safe direction: the counts come
   * from a request that can fail, and a failed count must not be read as an
   * empty record and hide a tab holding hundreds of rows.
   */
  personRecordCounts?: PersonRecordCounts;
  /** Whether the profile owner may need the route to manage hidden debates. */
  isOwner?: boolean;
  /**
   * Whether the space's home entity is a Topic, so it opens on the topic Explore feed.
   *
   * Explore takes the bare URL and leads the row, as it does on a topic page, and the space's
   * authored page moves to Overview at `/overview` beside it.
   */
  isTopicSpace?: boolean;
};

/**
 * The leading system tabs every space opens with: Overview, or Explore then Overview.
 *
 * On a topic space Explore stands alone before a rule, the way it does on a topic page: it is the
 * topic's feed, and everything after the rule is the space's.
 */
function leadingSpaceTabs(spaceId: string, overviewHref: string, isTopicSpace: boolean) {
  return isTopicSpace
    ? [
        { label: 'Explore', href: overviewHref },
        { label: 'Overview', href: spaceOverviewPageHref(spaceId, overviewHref, isTopicSpace), dividerBefore: true },
      ]
    : [{ label: 'Overview', href: overviewHref }];
}

/** The space's authored page: the bare URL, except on a topic space, where Explore has it. */
function spaceOverviewPageHref(spaceId: string, overviewHref: string, isTopicSpace: boolean) {
  return isTopicSpace ? `/space/${spaceId}/overview` : overviewHref;
}

export type PersonRecordCounts = {
  debates: number;
  totalDebates: number;
  positions: number;
  proposals: number;
};

export function buildSpaceTabs({
  spaceId,
  overviewHref,
  dynamicTabs,
  typeIds,
  isDebugDebatesPageEnabled,
  isProfile,
  personRecordCounts,
  isOwner = false,
  isTopicSpace = false,
}: BuildSpaceTabsParams): BuiltSpaceTab[] {
  const tabs: BuiltSpaceTab[] = [];

  const ALL_SPACES_TABS: BuiltSpaceTab[] = leadingSpaceTabs(spaceId, overviewHref, isTopicSpace).map(tab => ({
    ...tab,
    priority: 1 as const,
  }));

  const DEBUG_DEBATES_TAB: BuiltSpaceTab = {
    label: 'Debug debates',
    href: `/space/${spaceId}/debug-debates`,
    priority: 3,
  };

  /** Answering a scheduled debate, which has no other surface yet (GEO-2940). */
  const DEBUG_ROOMS_TAB: BuiltSpaceTab = {
    label: 'Debug rooms',
    href: `/space/${spaceId}/debug-debate-rooms`,
    priority: 3,
  };

  const SOME_SPACES_TABS: BuiltSpaceTab[] = [
    {
      label: 'Governance',
      href: `/space/${spaceId}/governance`,
      priority: 4,
    },
  ];

  const ACTIVITY_TAB: BuiltSpaceTab = {
    label: 'Activity',
    href: `/space/${spaceId}/activity`,
    priority: 5,
  };

  /**
   * A person's record (GEO-2859).
   *
   * These are the person's, not the space's: debates they took a side in,
   * claims they hold a position on, proposals they made anywhere. They stand in
   * for both Governance and Activity, which is why a person gets neither — a
   * personal space has no governance of its own, and Proposals is the same log
   * Activity was showing, with the vote and the outcome on it.
   */
  const isPerson = isProfile;

  // Overview is not in here and is never hidden: it is the profile itself, and a
  // person with an empty record still has a name, a bio and a rail.
  const countFor: Record<string, number | undefined> = {
    Debates: profileDebateNavigationCount(personRecordCounts?.debates, personRecordCounts?.totalDebates, isOwner),
    Positions: personRecordCounts?.positions,
    Proposals: personRecordCounts?.proposals,
  };

  const PERSON_TABS: BuiltSpaceTab[] = (
    [
      { label: 'Debates', href: `/space/${spaceId}/debates`, priority: 4 },
      { label: 'Positions', href: `/space/${spaceId}/positions`, priority: 4 },
      { label: 'Proposals', href: `/space/${spaceId}/proposals`, priority: 4 },
    ] satisfies BuiltSpaceTab[]
  ).filter(tab => hasRecordToShow(countFor[tab.label]));

  tabs.push(...ALL_SPACES_TABS);

  if (typeIds.includes(SystemIds.SPACE_TYPE)) {
    if (dynamicTabs.length > 0) {
      // Labels an authored tab cannot take, because the route behind each is
      // reachable no other way.
      //
      // Wider than it was. An authored "Claims" or "Debates" tab beating the
      // system one is fine on a space — those system tabs are not rendered
      // there at all. On a profile the four below *are* the record, and About
      // is the only path to the rail's facts below 1024px, where the rail drops
      // itself. Shadowing one does not replace it; it makes it unreachable.
      const reservedLabels = new Set([
        ...(isDebugDebatesPageEnabled ? [DEBUG_DEBATES_TAB.label, DEBUG_ROOMS_TAB.label] : []),
        ...(isPerson ? PERSON_TAB_LABELS : []),
      ]);
      const visibleDynamicTabs =
        reservedLabels.size > 0 ? dynamicTabs.filter(tab => !reservedLabels.has(tab.label)) : dynamicTabs;

      // A person's authored tabs go last, behind a rule: the three system tabs
      // are the record everyone's profile has, and what this person chose to
      // add is a different kind of thing. A space keeps them beside Overview,
      // where its own content has always led.
      tabs.push(
        ...visibleDynamicTabs.map((tab, index) => ({
          ...tab,
          priority: (isPerson ? 6 : 1) as 1 | 6,
          dividerBefore: isPerson && index === 0,
        }))
      );
    }
  }

  if (isDebugDebatesPageEnabled) tabs.push(DEBUG_DEBATES_TAB, DEBUG_ROOMS_TAB);

  if (typeIds.includes(SystemIds.SPACE_TYPE) && !isPerson) {
    tabs.push(...SOME_SPACES_TABS);
  }

  // The dedupe below is first-wins, so these would lose to an authored tab of
  // the same name — which is why those names are reserved above.
  if (isPerson) {
    tabs.push(...PERSON_TABS);

    // Last, and only where the rail is not. Below 1024px `StickySideRail` drops
    // itself rather than render something too narrow to read, and without this
    // the spaces, links and counts are simply unreachable on a phone.
    tabs.push({ ...aboutTab(spaceId), priority: 7 });
  }

  if (!isPerson) tabs.push(ACTIVITY_TAB);

  const seen = new Map<string, BuiltSpaceTab>();

  for (const tab of tabs) {
    if (!seen.has(tab.label)) {
      seen.set(tab.label, tab);
    }
  }

  return [...seen.values()].sort((a, b) => a.priority - b.priority);
}

export function SpaceTabs({
  spaceId,
  entityId,
  initialTabRelations,
  tabEntities,
  typeIds,
  isProfile,
  personRecordCounts,
  isTopicSpace = false,
}: SpaceTabsProps) {
  const { editable } = useEditable();
  const isDebugDebatesPageEnabled = useDebugDebatesPageEnabled();
  const isSpaceCallsEnabled = useFeatureFlag('spaceCalls');
  const isSpaceChatEnabled = useFeatureFlag('spaceChat');
  const { personalSpaceId } = usePersonalSpaceId();
  const isOwner = Boolean(personalSpaceId && ID.equals(personalSpaceId, spaceId));

  // Merge local tab relation changes with server data
  const mergedTabRelations = useRelations({
    mergeWith: initialTabRelations,
    selector: r => r.fromEntity.id === entityId && r.type.id === SystemIds.TABS_PROPERTY && r.spaceId === spaceId,
  });

  // Sort by position to get correct order
  const sortedTabRelations = sortRelations(mergedTabRelations);

  // Map sorted relations to tab entities, maintaining order.
  // For new local tabs (not yet published), fall back to the relation's toEntity data.
  const tabEntityMap = new Map(tabEntities.map(e => [e.id, e]));

  // Subscribe to live name values so inline renames show up without re-fetch.
  const tabEntityIdSet = React.useMemo(() => new Set(sortedTabRelations.map(r => r.toEntity.id)), [sortedTabRelations]);
  const liveNameValues = useValues({
    selector: v =>
      v.property.id === SystemIds.NAME_PROPERTY && v.spaceId === spaceId && tabEntityIdSet.has(v.entity.id),
  });
  const liveNameMap = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const v of liveNameValues) map.set(v.entity.id, v.value);
    return map;
  }, [liveNameValues]);

  const sortedTabEntities = sortedTabRelations.map(r => {
    const base = tabEntityMap.get(r.toEntity.id) ?? { id: r.toEntity.id, name: r.toEntity.name };
    const liveName = liveNameMap.get(r.toEntity.id);
    return liveName !== undefined ? { ...base, name: liveName } : base;
  });

  const overviewHref = NavUtils.toSpace(spaceId);

  // Our Community tab renders for non-person spaces, always as the 2nd tab (after
  // Overview) — and in addition to any custom "Community" tab the space authored.
  const isPersonSpace = isProfile;
  const showCommunity = typeIds.includes(SystemIds.SPACE_TYPE) && !isPersonSpace;
  // System tabs bracket the custom (dynamic) tabs: Overview + our Community lead,
  // Governance + Activity trail.
  const leadingTabs = leadingSpaceTabs(spaceId, overviewHref, isTopicSpace);
  const systemTabsBefore: SystemTab[] = [...leadingTabs];
  if (showCommunity) systemTabsBefore.push({ label: 'Community', href: `/space/${spaceId}/community` });
  // Calls (GEO-3420), except where geo-chat says the space has none (a personal one).
  const callsQuery = useSpaceCalls(spaceId, showCommunity && isSpaceCallsEnabled, { live: false });
  const showCalls = showCommunity && isSpaceCallsEnabled && callsQuery.data?.supported !== false;
  // Fresh through the header's live read of the same list (SpaceCallEntry, on every space with Calls).
  const callsLive = liveSpaceCall(callsQuery.data) !== null;
  const callsTab = showCalls
    ? [{ label: 'Calls', href: spaceCallsTabPath(spaceId), ...(callsLive ? { live: true } : {}) }]
    : [];
  // Chat (GEO-3422), except where geo-chat says the space has no rooms.
  const chatRooms = useSpaceChatRooms(spaceId, showCommunity && isSpaceChatEnabled);
  const showChat = showCommunity && isSpaceChatEnabled && chatRooms.data?.supported !== false;
  const chatUnread = chatRooms.data?.channelsEnabled ? unreadLabel(spaceUnreadCount(chatRooms.data.rooms)) : null;
  const chatTab = showChat
    ? [{ label: 'Chat', href: spaceChatTabPath(spaceId), ...(chatUnread ? { badge: chatUnread } : {}) }]
    : [];
  // Chat, then Calls: the two tabs only the flags show, in the design's order.
  systemTabsBefore.push(...chatTab, ...callsTab);

  const systemTabsAfter: SystemTab[] = [];

  if (isDebugDebatesPageEnabled) {
    systemTabsAfter.push(
      { label: 'Debug debates', href: `/space/${spaceId}/debug-debates` },
      { label: 'Debug rooms', href: `/space/${spaceId}/debug-debate-rooms` }
    );
  }

  if (showCommunity) systemTabsAfter.push({ label: 'Governance', href: `/space/${spaceId}/governance` });

  // The same three the read-only path builds, so a person's record does not
  // disappear the moment they switch their own profile into edit mode — and
  // *before* the authored tabs, which is where they sit on a profile.
  if (isPersonSpace) {
    systemTabsBefore.push(
      { label: 'Debates', href: `/space/${spaceId}/debates` },
      { label: 'Positions', href: `/space/${spaceId}/positions` },
      { label: 'Proposals', href: `/space/${spaceId}/proposals` }
    );
    systemTabsAfter.push(aboutTab(spaceId));
  } else {
    systemTabsAfter.push({ label: 'Activity', href: `/space/${spaceId}/activity` });
  }

  if (editable && typeIds.includes(SystemIds.SPACE_TYPE)) {
    /*
     * No reserved-label filter here, unlike the read-only path below, and that
     * asymmetry is deliberate.
     *
     * Read-only hides an authored tab whose name collides with one of the four
     * record labels, because shadowing a record tab makes it unreachable and
     * About is the only route to the rail's facts below 1024px. Doing the same
     * in edit mode would leave the owner a tab they can neither see nor rename
     * nor delete — an orphan, which is strictly worse than a duplicate.
     *
     * So edit mode is the escape hatch: the authored tab is a draggable
     * `SortableTab` carrying rename and delete, beside the system tab's plain
     * `StaticTab`, so the two are told apart by what they can do even where
     * their labels match.
     *
     * Three spaces in the graph are in this position today — one authored
     * `Debates`, one `Positions`, one `About`. (Seventy-two more authored
     * `About` tabs sit on DAO spaces, which the reservation never touches.)
     * Whether the owner should also be *warned* that a tab of theirs is hidden
     * in the read-only view is a design question, not a bug in this branch.
     */
    const editableTabs = sortedTabRelations.map((relation, i) => ({
      relation,
      entityId: sortedTabEntities[i].id,
      name: sortedTabEntities[i].name ?? '',
      href: `${overviewHref}?tabId=${sortedTabEntities[i].id}`,
    }));

    return (
      <EditableTabGroup
        entityId={entityId}
        spaceId={spaceId}
        editableTabs={editableTabs}
        systemTabsBefore={systemTabsBefore}
        systemTabsAfter={systemTabsAfter}
        overviewHref={overviewHref}
        closedTabHref={spaceOverviewPageHref(spaceId, overviewHref, isTopicSpace)}
      />
    );
  }

  // Custom (content) tabs, in their authored order.
  const dynamicTabs = sortedTabEntities.map(entity => ({
    label: entity.name ?? '',
    href: `${overviewHref}?tabId=${entity.id}`,
  }));

  const baseTabs = buildSpaceTabs({
    personRecordCounts,
    spaceId,
    overviewHref,
    dynamicTabs,
    typeIds,
    isDebugDebatesPageEnabled,
    isProfile,
    isOwner,
    isTopicSpace,
  });

  // Overview (or Explore and Overview), then our Community tab, then everything else.
  const tabs = showCommunity
    ? [
        ...baseTabs.slice(0, leadingTabs.length),
        { label: 'Community', href: `/space/${spaceId}/community`, priority: 1 as const },
        ...chatTab.map(tab => ({ ...tab, priority: 1 as const })),
        ...callsTab.map(tab => ({ ...tab, priority: 1 as const })),
        ...baseTabs.slice(leadingTabs.length),
      ]
    : baseTabs;

  return <TabGroup tabs={tabs} />;
}
