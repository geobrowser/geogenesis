'use client';

import { Position, SystemIds } from '@geoprotocol/geo-sdk/lite';
import { useQuery } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useSelector } from '@xstate/store/react';

import * as React from 'react';

import cx from 'classnames';
import { Effect } from 'effect';
import equal from 'fast-deep-equal';
import { useSetAtom, useStore } from 'jotai';

import { useActionContext } from '~/core/action-context-provider';
import { publishedEdit, reviewChangesOpened } from '~/core/analytics';
import { observeOperation } from '~/core/analytics-operations';
import { BOUNTIES_RELATION_TYPE, BOUNTY_TYPE_ID, PLACEHOLDER_SPACE_IMAGE, PROPOSAL_TYPE_ID } from '~/core/constants';
import { useAutofocus } from '~/core/hooks/use-autofocus';
import { useEnterAnimationSettled } from '~/core/hooks/use-enter-animation-settled';
import { useEntitySidePanel } from '~/core/hooks/use-entity-side-panel';
import { useIsFastPathRestricted } from '~/core/hooks/use-fast-path-restricted';
import { useGeoProfile } from '~/core/hooks/use-geo-profile';
import { useKeyboardShortcuts } from '~/core/hooks/use-keyboard-shortcuts';
import { useLocalChanges } from '~/core/hooks/use-local-changes';
import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import { type ProposalVotingMode, usePublish } from '~/core/hooks/use-publish';
import { useSpaceId } from '~/core/hooks/use-space-id';
import { useToast } from '~/core/hooks/use-toast';
import { useVotingSettings } from '~/core/hooks/use-voting-settings';
import { ID } from '~/core/id';
import type { Space } from '~/core/io/dto/spaces';
import { getAllEntities, getEntityNames, getRelationsByToEntityIds, getSpaces } from '~/core/io/queries';
import { fetchSpaceWithParents } from '~/core/io/subgraph/fetch-space-with-parents';
import { pendingChanges } from '~/core/review/pending-changes';
import {
  buildIsNewEntity,
  buildOwnershipIndex,
  collectCandidateEntityIds,
  collectOpsForEntities,
  countEntityChanges,
  expandDiscardSet,
  findDanglingDependencies,
  getDeselectionBlockers,
  selectOpsForPublish,
} from '~/core/review/publish-selection';
import { useNetChanges } from '~/core/review/use-net-changes';
import { useDiff } from '~/core/state/diff-store';
import { isPendingPersonalSpaceId, usePendingPersonalSpace } from '~/core/state/pending-personal-space';
import { statusBarStateAtom, useStatusBar } from '~/core/state/status-bar-store';
import { resolveRelationNames } from '~/core/sync/store';
import { useMutate } from '~/core/sync/use-mutate';
import { useRelations, useValues } from '~/core/sync/use-store';
import { useSyncEngine } from '~/core/sync/use-sync-engine';
import type { Relation as StoreRelation, Value as StoreValue } from '~/core/types';
import type { EntityDiff } from '~/core/utils/diff/types';
import { useAccountAddress } from '~/core/wallet/account-readiness';

import { Button, SmallButton, SquareButton } from '~/design-system/button';
import { Dropdown } from '~/design-system/dropdown';
import { NativeGeoImage } from '~/design-system/geo-image';
import { Close } from '~/design-system/icons/close';
import { Gem } from '~/design-system/icons/gem';
import { Pending } from '~/design-system/pending';
import { Skeleton } from '~/design-system/skeleton';
import { SlideUp } from '~/design-system/slide-up';
import { Text } from '~/design-system/text';

import { ChangedEntity, hasVisibleChanges } from '~/partials/diffs/changed-entity';
import { ProposalPathSelector } from '~/partials/governance/proposal-path-selector';
import { ProposalNameTip, useProposalNameTip } from '~/partials/hints/proposal-name-tip';

import {
  BountyLinkingPanel,
  buildBounties,
  buildBounty,
  buildBountyAllocationTargets,
  hasBountyTaskStatusDoneRelation,
  isAllocatedToUser,
  isBountyTypeRelation,
} from './bounty-linking';
import type { Bounty } from './bounty-linking/types';
import { useReviewSpace } from './use-review-space';
import {
  clearPersonalProfileSessionDismissStorage,
  editorContentVersionAtom,
  personalProfileSuggestedDismissAtom,
  personalProfileSuggestedTasksAtom,
} from '~/atoms';

type Proposals = Record<string, { name: string; description: string }>;

const EMPTY_ID_SET: ReadonlySet<string> = new Set();

function orderVisibleEntitiesStable(
  entities: EntityDiff[],
  orderStateRef: React.MutableRefObject<{ spaceId: string; order: string[] }>,
  activeSpace: string
): EntityDiff[] {
  const filtered = entities.filter(hasVisibleChanges);
  if (!activeSpace) return filtered;

  if (orderStateRef.current.spaceId !== activeSpace) {
    orderStateRef.current = { spaceId: activeSpace, order: [] };
  }

  const visibleIds = new Set(filtered.map(e => e.entityId));
  const nextOrder = orderStateRef.current.order.filter(id => visibleIds.has(id));
  for (const entity of filtered) {
    if (!nextOrder.includes(entity.entityId)) {
      nextOrder.push(entity.entityId);
    }
  }
  orderStateRef.current.order = nextOrder;

  const byId = new Map(filtered.map(e => [e.entityId, e]));
  return nextOrder.map(id => byId.get(id)).filter((e): e is EntityDiff => e != null);
}

function bountySpaceFallbackLabel(spaceId: string): string {
  const compact = spaceId.replace(/-/g, '');
  return compact.length > 14 ? `${compact.slice(0, 6)}…${compact.slice(-4)}` : spaceId;
}

export const ReviewChanges = () => {
  const {
    isReviewOpen,
    setIsReviewOpen,
    reviewVersion,
    reviewTargetVersion,
    activeSpace: diffPreferredSpaceId,
    setActiveSpace: setDiffPreferredSpaceId,
  } = useDiff();
  const { state: statusBarState, dispatch: dispatchStatusBar } = useStatusBar();
  const jotaiStore = useStore();
  const { makeProposal } = usePublish();
  const { store } = useSyncEngine();
  const { storage } = useMutate();
  const [, setToast] = useToast();
  const bumpEditorContentVersion = useSetAtom(editorContentVersionAtom);
  const resetSuggestedTasks = useSetAtom(personalProfileSuggestedTasksAtom);
  const resetSuggestedDismiss = useSetAtom(personalProfileSuggestedDismissAtom);
  const { openSidePanel } = useEntitySidePanel();
  const { personalSpaceId } = usePersonalSpaceId();
  const { isPending: isPersonalSpacePending } = usePendingPersonalSpace();
  const address = useAccountAddress() ?? undefined;
  const { profile } = useGeoProfile(address);
  const personalPageEntityId = profile?.id ?? null;

  const currentSpaceId = useSpaceId();

  const [proposals, setProposals] = React.useState<Proposals>({});
  const [isPublishing, setIsPublishing] = React.useState(false);
  const [spaces, setSpaces] = React.useState<Space[]>([]);
  const [isBountyLinkingOpen, setIsBountyLinkingOpen] = React.useState(false);
  const [selectedBountyIds, setSelectedBountyIds] = React.useState<Set<string>>(new Set());

  const { spaceIds: dedupedSpacesWithActions } = useNetChanges();

  const spacesKey = [...dedupedSpacesWithActions].sort().join(',');
  const { activeSpace, setActiveSpace } = useReviewSpace({
    spaceIds: dedupedSpacesWithActions,
    isReviewOpen,
    preferredSpaceVersion: reviewTargetVersion,
    preferredSpaceId: diffPreferredSpaceId,
    currentSpaceId,
  });

  React.useEffect(() => {
    if (!isReviewOpen) {
      setDiffPreferredSpaceId('');
    }
  }, [isReviewOpen, setDiffPreferredSpaceId]);

  React.useEffect(() => {
    // Don't clear spaces metadata when dedupedSpacesWithActions becomes empty (e.g. after
    // publishing). The space name/image are still needed in the top bar during the
    // publish-complete state. Stale metadata is harmless and gets replaced on the next fetch.
    if (dedupedSpacesWithActions.length === 0) {
      return;
    }

    const fetchSpaces = async () => {
      const result = await Effect.runPromise(getSpaces({ spaceIds: dedupedSpacesWithActions }));
      setSpaces(result);
    };

    fetchSpaces();
    // `spacesKey` is the sorted join of `dedupedSpacesWithActions`, and standing in for it on
    // purpose: this only wants to refetch when the set of spaces actually changes, not whenever
    // the memo behind it produces an equal array with a new identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spacesKey]);

  // Debounced auto-close: avoids flashing closed during import's clear→rebuild gap.
  const closeTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (dedupedSpacesWithActions.length === 0 && statusBarState.reviewState !== 'publishing-contract') {
      closeTimerRef.current = setTimeout(() => {
        setIsReviewOpen(false);
      }, 500);
    } else {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    }

    return () => {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
    };
    // `spacesKey` again stands in for `dedupedSpacesWithActions`; see the effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spacesKey, statusBarState.reviewState, setIsReviewOpen]);

  const rawProposalName = proposals[activeSpace]?.name ?? '';
  const proposalName = rawProposalName.trim();

  const valuesFromSpace = useSelector(
    pendingChanges,
    changes => changes.values.filter(value => value.spaceId === activeSpace),
    equal
  );

  const relationsFromSpace = useSelector(
    pendingChanges,
    changes => changes.relations.filter(relation => relation.spaceId === activeSpace).map(resolveRelationNames),
    equal
  );

  const allSpaceRelations = useRelations({
    selector: r => r.spaceId === activeSpace,
  });

  const bountyTypeRelations = useRelations({
    selector: r => r.spaceId === activeSpace && r.type.id === SystemIds.TYPES_PROPERTY && r.isDeleted !== true,
  });

  const bountyEntityIds = React.useMemo(() => {
    const ids = bountyTypeRelations.filter(isBountyTypeRelation).map(relation => relation.fromEntity.id);
    return [...new Set(ids)];
  }, [bountyTypeRelations]);

  const bountyEntityIdSet = React.useMemo(() => new Set(bountyEntityIds), [bountyEntityIds]);

  const bountyValues = useValues({
    selector: value =>
      value.spaceId === activeSpace && bountyEntityIdSet.has(value.entity.id) && value.isDeleted !== true,
  });

  const bountyRelations = useRelations({
    selector: relation =>
      relation.spaceId === activeSpace && bountyEntityIdSet.has(relation.fromEntity.id) && relation.isDeleted !== true,
  });

  const { data: bountySearchSpaceIds = [] } = useQuery({
    queryKey: ['bounty-link-spaces-with-parents', activeSpace],
    enabled: Boolean(activeSpace && isReviewOpen),
    staleTime: 60_000,
    queryFn: async () => {
      if (!activeSpace) return [];
      return await fetchSpaceWithParents(activeSpace);
    },
  });

  const { data: remoteBountyEntities = [] } = useQuery({
    queryKey: ['bounties-by-type', bountySearchSpaceIds.join(','), BOUNTY_TYPE_ID],
    enabled: bountySearchSpaceIds.length > 0 && isReviewOpen,
    staleTime: 60_000,
    queryFn: async () => {
      if (bountySearchSpaceIds.length === 0) return [];
      const pages = await Promise.all(
        bountySearchSpaceIds.map(spaceId =>
          Effect.runPromise(
            getAllEntities({
              spaceId,
              typeIds: { is: BOUNTY_TYPE_ID },
            })
          )
        )
      );
      const merged = new Map<string, (typeof pages)[0]['entities'][0]>();
      for (const { entities } of pages) {
        for (const entity of entities) {
          merged.set(entity.id, entity);
        }
      }
      return [...merged.values()];
    },
  });

  const allBountyIds = React.useMemo(() => {
    const remoteIds = remoteBountyEntities.map(entity => entity.id);
    return [...new Set([...bountyEntityIds, ...remoteIds])].sort();
  }, [bountyEntityIds, remoteBountyEntities]);

  const { data: bountySubmissionRelations = [] } = useQuery({
    queryKey: ['bounty-submission-relations', allBountyIds],
    enabled: allBountyIds.length > 0 && isReviewOpen,
    staleTime: 60_000,
    queryFn: async () => {
      return await Effect.runPromise(getRelationsByToEntityIds(allBountyIds, BOUNTIES_RELATION_TYPE));
    },
  });

  const { data: bountyPersonalSubmissionRelations = [] } = useQuery({
    queryKey: ['bounty-submission-relations-personal', allBountyIds, personalSpaceId],
    enabled: allBountyIds.length > 0 && isReviewOpen && Boolean(personalSpaceId),
    staleTime: 60_000,
    queryFn: async () => {
      if (!personalSpaceId) return [];
      return await Effect.runPromise(getRelationsByToEntityIds(allBountyIds, BOUNTIES_RELATION_TYPE, personalSpaceId));
    },
  });

  const bountySubmissionCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const relation of bountySubmissionRelations) {
      const id = relation.toEntityId;
      if (!id) continue;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [bountySubmissionRelations]);

  const bountyPersonalSubmissionCounts = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const relation of bountyPersonalSubmissionRelations) {
      const id = relation.toEntityId;
      if (!id) continue;
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [bountyPersonalSubmissionRelations]);

  const { bounties, bountiesById } = React.useMemo(() => {
    if (!personalSpaceId) {
      return { bounties: [], bountiesById: new Map<string, Bounty>() };
    }

    const allocationTargets = buildBountyAllocationTargets(personalSpaceId, personalPageEntityId);
    const localResult = buildBounties(
      bountyEntityIds,
      bountyValues,
      bountyRelations,
      bountySubmissionCounts,
      bountyPersonalSubmissionCounts,
      allocationTargets,
      activeSpace,
      personalSpaceId
    );
    const remoteBounties = remoteBountyEntities
      .filter(
        entity =>
          isAllocatedToUser(entity.relations ?? [], allocationTargets) &&
          !hasBountyTaskStatusDoneRelation(entity.relations ?? [])
      )
      .map(entity => {
        const bountySpaceId = entity.spaces?.[0] ?? activeSpace;
        return buildBounty(
          entity.id,
          entity.values ?? [],
          entity.relations ?? [],
          bountySubmissionCounts,
          bountyPersonalSubmissionCounts,
          bountySpaceId,
          personalSpaceId
        );
      });

    const merged = new Map<string, Bounty>();
    for (const bounty of remoteBounties) merged.set(bounty.id, bounty);
    for (const bounty of localResult.bounties) merged.set(bounty.id, bounty);

    return { bounties: Array.from(merged.values()), bountiesById: merged };
  }, [
    bountyEntityIds,
    bountyValues,
    bountyRelations,
    remoteBountyEntities,
    bountySubmissionCounts,
    bountyPersonalSubmissionCounts,
    activeSpace,
    personalSpaceId,
    personalPageEntityId,
  ]);

  const bountySpaceIdsForLabels = React.useMemo(
    () => [...new Set(bounties.map(b => b.spaceId).filter((id): id is string => Boolean(id)))].sort(),
    [bounties]
  );

  const { data: bountyLabelSpaces = [] } = useQuery({
    queryKey: ['bounty-space-labels', bountySpaceIdsForLabels.join(',')],
    enabled: bountySpaceIdsForLabels.length > 0 && isReviewOpen,
    staleTime: 60_000,
    queryFn: async () => {
      if (bountySpaceIdsForLabels.length === 0) return [];
      return await Effect.runPromise(getSpaces({ spaceIds: bountySpaceIdsForLabels }));
    },
  });

  const bountySpaceRowById = React.useMemo(() => {
    const m = new Map<string, { label: string; image: string }>();
    for (const id of bountySpaceIdsForLabels) {
      const space = bountyLabelSpaces.find(s => s.id === id);
      const name = space?.entity?.name?.trim();
      const label = name && name.length > 0 ? name : bountySpaceFallbackLabel(id);
      const image =
        space?.entity?.image && space.entity.image.length > 0 ? space.entity.image : PLACEHOLDER_SPACE_IMAGE;
      m.set(id, { label, image });
    }
    return m;
  }, [bountyLabelSpaces, bountySpaceIdsForLabels]);

  const bountiesWithSpaceLabels = React.useMemo(
    (): Bounty[] =>
      bounties.map(b => {
        const row = b.spaceId ? bountySpaceRowById.get(b.spaceId) : undefined;
        return {
          ...b,
          spaceLabel: b.spaceId ? (row?.label ?? bountySpaceFallbackLabel(b.spaceId)) : null,
          spaceImage: b.spaceId ? (row?.image ?? PLACEHOLDER_SPACE_IMAGE) : null,
        };
      }),
    [bounties, bountySpaceRowById]
  );

  const bountyIdSet = React.useMemo(() => new Set(bounties.map(bounty => bounty.id)), [bounties]);

  // While the optimistic personal space is still being created on-chain there's
  // no real space to publish into (and edits buffered under the `pending:`
  // sentinel can't be proposed). Gate Publish until setup finishes.
  const isPublishGatedByPendingSetup = isPersonalSpacePending || isPendingPersonalSpaceId(activeSpace);

  // Focus the proposal name input after the SlideUp animation completes (0.5s delay + 0.5s duration)
  const proposalNameRef = useAutofocus<HTMLInputElement>(isReviewOpen, 1000);
  const proposalNameSectionRef = React.useRef<HTMLDivElement>(null);

  const [entities, isLoadingChanges] = useLocalChanges(activeSpace, reviewVersion);
  const stableEntityOrderRef = React.useRef<{ spaceId: string; order: string[] }>({ spaceId: '', order: [] });
  const visibleEntities = React.useMemo(
    () => orderVisibleEntitiesStable(entities, stableEntityOrderRef, activeSpace),
    [entities, activeSpace]
  );
  const hasVisibleEntities = visibleEntities.length > 0;
  const hasRemainingSpaces = dedupedSpacesWithActions.length > 0;
  const activeSpaceMetadata = spaces.find(s => s.id === activeSpace);

  // Excluded ids (not included) so new rows mid-review stay selected by default.
  const [excludedEntityIds, setExcludedEntityIds] = React.useState<ReadonlySet<string>>(new Set());

  const [collapsedEntityIds, setCollapsedEntityIds] = React.useState<ReadonlySet<string>>(new Set());

  React.useEffect(() => {
    setExcludedEntityIds(new Set());
    setCollapsedEntityIds(new Set());
  }, [activeSpace]);

  const toggleEntityCollapsed = React.useCallback((entityId: string) => {
    setCollapsedEntityIds(prev => {
      const next = new Set(prev);
      if (next.has(entityId)) {
        next.delete(entityId);
      } else {
        next.add(entityId);
      }
      return next;
    });
  }, []);

  const ownershipIndex = React.useMemo(
    () => buildOwnershipIndex(visibleEntities, allSpaceRelations),
    [visibleEntities, allSpaceRelations]
  );

  const selectedEntityIds = React.useMemo(
    () => new Set([...ownershipIndex.displayIds].filter(id => !excludedEntityIds.has(id))),
    [ownershipIndex, excludedEntityIds]
  );

  // Full store read for touched ids — not pending-only, or everything looks new.
  const candidateEntityIds = React.useMemo(
    () => collectCandidateEntityIds(ownershipIndex, relationsFromSpace),
    [ownershipIndex, relationsFromSpace]
  );
  const candidateValues = useValues({
    selector: v => candidateEntityIds.has(v.entity.id),
    includeDeleted: true,
  });
  const candidateRelations = useRelations({
    selector: r => candidateEntityIds.has(r.fromEntity.id) || candidateEntityIds.has(r.entityId),
    includeDeleted: true,
  });

  const storeIsNewEntity = React.useMemo(
    () => buildIsNewEntity(candidateValues, candidateRelations),
    [candidateValues, candidateRelations]
  );

  // Relation targets with no review row that the store still reads as new.
  const unresolvedLinkTargetIds = React.useMemo(() => {
    const ids = new Set<string>();
    for (const relation of relationsFromSpace) {
      const targetId = relation.toEntity.id;
      if (ownershipIndex.ownerOf.has(targetId)) continue; // has a row, or folds into one
      if (!storeIsNewEntity(targetId)) continue; // store already knows it exists
      ids.add(targetId);
    }
    return [...ids].sort();
  }, [relationsFromSpace, ownershipIndex, storeIsNewEntity]);

  const hasUnresolvedLinkTargets = isReviewOpen && unresolvedLinkTargetIds.length > 0;

  const {
    data: confirmedOnGraphIds = EMPTY_ID_SET,
    isPending: isLinkTargetLookupPending,
    isError: linkTargetLookupErrored,
    refetch: retryLinkTargetLookup,
  } = useQuery({
    queryKey: ['review-link-target-existence', unresolvedLinkTargetIds.join(',')],
    enabled: hasUnresolvedLinkTargets,
    staleTime: 30_000,
    queryFn: async ({ signal }) => {
      const entities = await Effect.runPromise(getEntityNames(unresolvedLinkTargetIds, signal));
      return new Set(entities.map(entity => entity.id));
    },
  });

  const isResolvingLinkTargets = hasUnresolvedLinkTargets && isLinkTargetLookupPending;

  const linkTargetLookupFailed = hasUnresolvedLinkTargets && linkTargetLookupErrored;

  const isNewEntity = React.useMemo(
    () => buildIsNewEntity(candidateValues, candidateRelations, confirmedOnGraphIds),
    [candidateValues, candidateRelations, confirmedOnGraphIds]
  );

  const deselectionBlockers = React.useMemo(
    () => getDeselectionBlockers(ownershipIndex, selectedEntityIds, relationsFromSpace, isNewEntity),
    [ownershipIndex, selectedEntityIds, relationsFromSpace, isNewEntity]
  );

  const changeCountByEntity = React.useMemo(
    () => new Map(visibleEntities.map(entity => [entity.entityId, countEntityChanges(entity)])),
    [visibleEntities]
  );

  const selectedChangeCount = React.useMemo(
    () =>
      visibleEntities
        .filter(entity => selectedEntityIds.has(entity.entityId))
        .reduce((total, entity) => total + (changeCountByEntity.get(entity.entityId) ?? 0), 0),
    [visibleEntities, selectedEntityIds, changeCountByEntity]
  );

  const toggleEntitySelection = React.useCallback(
    (entityId: string) => {
      setExcludedEntityIds(prev => {
        const next = new Set(prev);
        if (next.has(entityId)) {
          next.delete(entityId);
        } else {
          if ((deselectionBlockers.get(entityId)?.length ?? 0) > 0) return prev;
          next.add(entityId);
        }
        return next;
      });
    },
    [deselectionBlockers]
  );

  const selectAllEntities = React.useCallback(() => setExcludedEntityIds(new Set()), []);

  const unselectAllEntities = React.useCallback(
    () => setExcludedEntityIds(new Set(ownershipIndex.displayIds)),
    [ownershipIndex]
  );

  /**
   * Throws a row's edits away and reverts it to the published version.
   */
  const discardEntities = React.useCallback(
    (entityIds: ReadonlySet<string>, label: string) => {
      if (!activeSpace || entityIds.size === 0) return;

      // Refuse only when a holder outside this discard set still needs the target. Discarding
      // holder + target together is fine; discarding the target alone is not.
      const wouldDangle = [...entityIds].some(id =>
        (deselectionBlockers.get(id) ?? []).some(holder => !entityIds.has(holder))
      );
      if (wouldDangle) return;

      // Cascade new rows that would be left with no remaining inbound links.
      const toDiscard = expandDiscardSet(ownershipIndex, entityIds, allSpaceRelations, isNewEntity);
      const removed = collectOpsForEntities(ownershipIndex, toDiscard, valuesFromSpace, relationsFromSpace);
      if (removed.values.length === 0 && removed.relations.length === 0) return;

      store.clearLocalChangesByIds({
        spaceId: activeSpace,
        valueIds: removed.values.map(value => value.id),
        relationIds: removed.relations.map(relation => relation.id),
      });
      bumpEditorContentVersion(version => version + 1);

      setToast(
        <>
          <span>{label} reverted to the published version</span>
          <button
            type="button"
            onClick={() => {
              for (const value of removed.values) storage.values.set(value);
              for (const relation of removed.relations) storage.relations.set(relation);
              bumpEditorContentVersion(version => version + 1);
              setToast(null);
            }}
            className="shrink-0 underline"
          >
            Undo
          </button>
        </>
      );
    },
    [
      activeSpace,
      ownershipIndex,
      allSpaceRelations,
      valuesFromSpace,
      relationsFromSpace,
      deselectionBlockers,
      isNewEntity,
      store,
      storage,
      setToast,
      bumpEditorContentVersion,
    ]
  );

  const discardSelectedEntities = React.useCallback(() => {
    const count = selectedEntityIds.size;
    const discardsEverything = count > 0 && count === ownershipIndex.displayIds.size;
    discardEntities(selectedEntityIds, count === 1 ? '1 edit' : `${count} edits`);
    if (discardsEverything) {
      resetSuggestedTasks({ bio: false, work: false, education: false, skills: false, post: false });
      resetSuggestedDismiss({ forever: false, softDismissCount: 0 });
      clearPersonalProfileSessionDismissStorage();
    }
  }, [discardEntities, selectedEntityIds, ownershipIndex.displayIds.size, resetSuggestedTasks, resetSuggestedDismiss]);

  const publishSelection = React.useMemo(
    () => selectOpsForPublish(ownershipIndex, selectedEntityIds, valuesFromSpace, relationsFromSpace),
    [ownershipIndex, selectedEntityIds, valuesFromSpace, relationsFromSpace]
  );

  const selectedEntityCount = selectedEntityIds.size;
  const totalEntityCount = ownershipIndex.displayIds.size;
  const isPartialPublish = selectedEntityCount < totalEntityCount;

  const publishButtonLabel = isPartialPublish ? 'Publish selected edits' : 'Publish all edits';

  const hasSelectedEntities = selectedEntityIds.size > 0;
  const isReadyToPublish = proposalName.length > 0 && hasSelectedEntities;

  // Fast/slow path selection (design 62501-94092). Every DAO-space submitter gets the
  // choice — members as well as editors. Personal spaces don't vote at all.
  const canChoosePath = activeSpaceMetadata?.type === 'DAO';
  const { votingSettings: activeSpaceVotingSettings } = useVotingSettings(activeSpaceMetadata?.address, canChoosePath);
  // A space with disableFastPathAccessForNewMembers grants incoming members the
  // FAST_PATH_RESTRICTED role; a fast-path proposal from one reverts during simulation.
  const { isFastPathRestricted } = useIsFastPathRestricted(
    activeSpaceMetadata?.address,
    personalSpaceId,
    canChoosePath
  );
  const [votingMode, setVotingMode] = React.useState<ProposalVotingMode>('FAST');

  // Reset to the default fast path whenever the active space changes so a slow-path
  // choice for one space doesn't silently carry over to the next. Restricted authors
  // start on — and stay on — the review path: the role resolves asynchronously, so
  // this also corrects a FAST default that was chosen before the answer arrived,
  // which is what otherwise submits a proposal doomed to revert.
  React.useEffect(() => {
    setVotingMode(isFastPathRestricted ? 'SLOW' : 'FAST');
  }, [activeSpace, isFastPathRestricted]);

  const { settled: slideUpEnterSettled, onEnterAnimationComplete: onSlideUpEnterAnimationComplete } =
    useEnterAnimationSettled(isReviewOpen);

  const { open: proposalNameTipOpen, dismiss: dismissProposalNameTip } = useProposalNameTip({
    enabled: isReviewOpen && hasRemainingSpaces && statusBarState.reviewState === 'idle',
    slideUpEnterSettled,
  });
  const lastReviewOpenAnalyticsKey = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!isReviewOpen) {
      lastReviewOpenAnalyticsKey.current = null;
      return;
    }

    if (isLoadingChanges || !activeSpace) {
      return;
    }

    const analyticsKey = `${reviewVersion}:${activeSpace}`;

    if (lastReviewOpenAnalyticsKey.current === analyticsKey) {
      return;
    }

    lastReviewOpenAnalyticsKey.current = analyticsKey;
    reviewChangesOpened({
      content_id: `review_changes:${reviewVersion}:${activeSpace}`,
      content_type: 'review_changes',
      source: 'review_panel',
      space_id: activeSpace,
      value_count: valuesFromSpace.length,
      relation_count: relationsFromSpace.length,
      entity_count: visibleEntities.length,
      space_count: dedupedSpacesWithActions.length,
    });
  }, [
    activeSpace,
    dedupedSpacesWithActions.length,
    isLoadingChanges,
    isReviewOpen,
    relationsFromSpace.length,
    reviewVersion,
    valuesFromSpace.length,
    visibleEntities.length,
  ]);

  const scrollContainerRef = React.useRef<HTMLDivElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: visibleEntities.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => 300,
    overscan: 3,
    gap: 8,
  });

  React.useEffect(() => {
    rowVirtualizer.measure();
  }, [entities, visibleEntities.length, excludedEntityIds, collapsedEntityIds, rowVirtualizer]);

  const handleOpenReviewEntity = React.useCallback(
    (entityId: string) => {
      if (!activeSpace) return;

      bumpEditorContentVersion(v => v + 1);
      openSidePanel(entityId, activeSpace, true, { openedFromReviewEdits: true });
    },
    [activeSpace, bumpEditorContentVersion, openSidePanel]
  );

  const handleProposalNameChange = (name: string) => {
    if (name.length > 0) {
      dismissProposalNameTip();
    }
    setProposals(prev => ({
      ...prev,
      [activeSpace]: { ...prev[activeSpace], name, description: prev[activeSpace]?.description ?? '' },
    }));
  };

  const getPublishContext = useActionContext('review_changes', 'space', activeSpace ?? '', {
    component: 'review_changes',
    overlay: 'modal',
  });
  const handleSubmit = React.useCallback(async () => {
    if (!activeSpace) return;
    if (!isReadyToPublish) return;
    if (isResolvingLinkTargets) return;
    if (linkTargetLookupFailed) return;

    const dangling = findDanglingDependencies(ownershipIndex, selectedEntityIds, relationsFromSpace, isNewEntity);
    if (dangling.length > 0) {
      dispatchStatusBar({
        type: 'ERROR',
        payload: `Cannot publish: ${dangling.length === 1 ? 'an edit still links' : 'edits still link'} to something excluded from this publish. Include it, or remove the link.`,
      });
      return;
    }

    setIsPublishing(true);
    const proposalEntityId = ID.createEntityId();
    const operation = observeOperation('publish', 'space', activeSpace, undefined, getPublishContext());

    let resolved = false;
    const publishSucceeded = await new Promise<boolean>(resolve => {
      const settle = (value: boolean) => {
        if (!resolved) {
          resolved = true;
          resolve(value);
        }
      };

      makeProposal({
        values: publishSelection.values,
        relations: publishSelection.relations,
        spaceId: activeSpace,
        name: proposalName,
        proposalId: proposalEntityId,
        votingMode: canChoosePath ? votingMode : undefined,
        onSuccess: () => {
          setProposals(prev => ({ ...prev, [activeSpace]: { name: '', description: '' } }));
          settle(true);
        },
        onError: () => {
          settle(false);
        },
      })
        .then(() => {
          // If makeProposal returned without calling onSuccess/onError
          // (e.g. missing smart account, empty values), resolve false
          // so the UI doesn't stay stuck in the publishing state.
          settle(false);
        })
        .catch(() => {
          settle(false);
        });
    });

    if (publishSucceeded) {
      operation.succeeded({
        content_id: proposalEntityId,
        target_entity_ids: [...selectedEntityIds],
        value_count: publishSelection.values.length,
        relation_count: publishSelection.relations.length,
      });
      publishedEdit({
        operation_id: proposalEntityId,
        publication_status: 'confirmed',
        content_id: proposalEntityId,
        content_type: 'publish',
        publish_flow: 'review_changes',
        publish_kind: activeSpaceMetadata?.type === 'PERSONAL' ? 'edit' : 'proposal',
        space_id: activeSpace,
        value_count: publishSelection.values.length,
        relation_count: publishSelection.relations.length,
      });
    }

    if (!publishSucceeded) operation.failed('unknown');

    if (publishSucceeded && selectedBountyIds.size > 0 && personalSpaceId) {
      const bountyLinkValues: StoreValue[] = [
        {
          id: ID.createValueId({
            entityId: proposalEntityId,
            propertyId: SystemIds.NAME_PROPERTY,
            spaceId: personalSpaceId,
          }),
          entity: {
            id: proposalEntityId,
            name: proposalName,
          },
          property: {
            id: SystemIds.NAME_PROPERTY,
            name: 'Name',
            dataType: 'TEXT',
          },
          spaceId: personalSpaceId,
          value: proposalName,
          isLocal: true,
          isDeleted: false,
          hasBeenPublished: false,
          timestamp: new Date().toISOString(),
        },
      ];

      const bountyTargetSpaceId = activeSpace !== personalSpaceId ? activeSpace : undefined;

      const proposalTypeRelation: StoreRelation = {
        id: ID.createEntityId(),
        entityId: ID.createEntityId(),
        spaceId: personalSpaceId,
        renderableType: 'RELATION',
        verified: false,
        position: Position.generate(),
        type: {
          id: SystemIds.TYPES_PROPERTY,
          name: 'Types',
        },
        fromEntity: {
          id: proposalEntityId,
          name: proposalName,
        },
        toEntity: {
          id: PROPOSAL_TYPE_ID,
          name: 'Proposal',
          value: PROPOSAL_TYPE_ID,
        },
      };

      const bountyLinkRelations: StoreRelation[] = [
        proposalTypeRelation,
        ...Array.from(selectedBountyIds).flatMap<StoreRelation>(bountyId => {
          const bounty = bountiesById.get(bountyId);
          if (!bounty) return [];
          return [
            {
              id: ID.createEntityId(),
              entityId: ID.createEntityId(),
              spaceId: personalSpaceId,
              toSpaceId: bountyTargetSpaceId,
              renderableType: 'RELATION',
              verified: false,
              position: Position.generate(),
              type: {
                id: BOUNTIES_RELATION_TYPE,
                name: 'Bounties',
              },
              fromEntity: {
                id: proposalEntityId,
                name: proposalName,
              },
              toEntity: {
                id: bounty.id,
                name: bounty.name,
                value: bounty.id,
              },
            },
          ];
        }),
      ];

      // Bounty linking publishes a SECOND proposal into the user's personal space.
      // If it fails, usePublish dispatches the underlying error — but the user
      // would have no way to know it was the bounty-link step that broke (their
      // primary edit already succeeded). Wrap the error with bounty-specific
      // context and offer Retry that re-runs only the bounty-link publish.
      const publishBountyLinks = async () => {
        let bountyFailed = false;
        await makeProposal({
          values: bountyLinkValues,
          relations: bountyLinkRelations,
          spaceId: personalSpaceId,
          name: `Bounty links for: ${proposalName}`,
          onSuccess: () => {
            setSelectedBountyIds(new Set());
          },
          onError: () => {
            bountyFailed = true;
          },
        });

        if (bountyFailed) {
          // usePublish clears the error atom on user-rejection (cancellation
          // shouldn't surface as an error). If there's no underlying error,
          // the user dismissed the wallet prompt — leave the status bar idle
          // rather than wrapping a phantom "Unknown error" message.
          const underlying = jotaiStore.get(statusBarStateAtom).error;
          if (!underlying) return;
          const linked = Array.from(selectedBountyIds)
            .map(id => bountiesById.get(id)?.name)
            .filter(Boolean)
            .join(', ');
          const wrapped = [
            `Bounty linking failed: your proposal "${proposalName}" was published successfully, but linking it to ${linked || 'the selected bounties'} did not.`,
            '',
            underlying,
          ].join('\n');
          dispatchStatusBar({ type: 'ERROR', payload: wrapped, retry: publishBountyLinks });
        }
      };

      await publishBountyLinks();
    }

    setIsPublishing(false);
  }, [
    getPublishContext,
    activeSpace,
    isReadyToPublish,
    isResolvingLinkTargets,
    linkTargetLookupFailed,
    makeProposal,
    relationsFromSpace,
    publishSelection,
    ownershipIndex,
    selectedEntityIds,
    isNewEntity,
    proposalName,
    activeSpaceMetadata?.type,
    canChoosePath,
    votingMode,
    selectedBountyIds,
    personalSpaceId,
    bountiesById,
    dispatchStatusBar,
    jotaiStore,
  ]);

  useKeyboardShortcuts(
    React.useMemo(
      () =>
        isReviewOpen && isReadyToPublish && !isPublishing && !isResolvingLinkTargets && !linkTargetLookupFailed
          ? [{ key: 'Enter', callback: () => handleSubmit() }]
          : [],
      [isReviewOpen, isReadyToPublish, isPublishing, isResolvingLinkTargets, linkTargetLookupFailed, handleSubmit]
    )
  );

  React.useEffect(() => {
    setIsBountyLinkingOpen(false);
    setSelectedBountyIds(new Set());
  }, [activeSpace]);

  React.useEffect(() => {
    if (selectedBountyIds.size === 0) return;
    setSelectedBountyIds(prev => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const id of prev) {
        if (bountyIdSet.has(id)) {
          next.add(id);
        }
      }
      return next.size === prev.size ? prev : next;
    });
  }, [bountyIdSet, selectedBountyIds.size]);

  const spaceOptions = spaces
    .filter(space => dedupedSpacesWithActions.includes(space.id))
    .map(space => ({
      label: (
        <div className="flex items-center gap-2">
          {space.entity.image && (
            <div className="h-5 w-5 overflow-hidden rounded">
              <NativeGeoImage value={space.entity.image} alt="" className="h-full w-full object-cover" />
            </div>
          )}
          <span>{space.entity.name ?? space.id}</span>
        </div>
      ),
      value: space.id,
      disabled: false,
      onClick: () => setActiveSpace(space.id),
    }));

  return (
    <>
      <SlideUp
        isOpen={isReviewOpen}
        setIsOpen={setIsReviewOpen}
        deferEscapeClose={proposalNameTipOpen}
        onEnterAnimationComplete={onSlideUpEnterAnimationComplete}
      >
        <div className="flex h-full w-full flex-col gap-2 bg-grey-01">
          <div className="flex shrink-0 items-center justify-between bg-white px-4 py-3">
            <div className="flex items-center gap-4">
              <SquareButton onClick={() => setIsReviewOpen(false)} icon={<Close />} />
              <span className="text-metadataMedium leading-none">Review your edits in</span>
              {dedupedSpacesWithActions.length > 1 ? (
                <Dropdown
                  trigger={
                    <div className="flex items-center gap-2">
                      {activeSpaceMetadata?.entity.image && (
                        <div className="h-5 w-5 overflow-hidden rounded">
                          <NativeGeoImage
                            value={activeSpaceMetadata.entity.image}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        </div>
                      )}
                      <span>{activeSpaceMetadata?.entity.name ?? activeSpace}</span>
                    </div>
                  }
                  options={spaceOptions}
                />
              ) : (
                <div className="flex items-center gap-2">
                  {activeSpaceMetadata?.entity.image && (
                    <div className="h-5 w-5 overflow-hidden rounded">
                      <NativeGeoImage
                        value={activeSpaceMetadata.entity.image}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </div>
                  )}
                  <span className="text-metadataMedium leading-none font-semibold">
                    {activeSpaceMetadata?.entity.name ?? activeSpace}
                  </span>
                </div>
              )}
            </div>
            {hasRemainingSpaces && (
              <div className="flex items-center gap-2">
                {isPublishGatedByPendingSetup && (
                  <span className="text-metadataMedium text-grey-04">Your space is finishing setup…</span>
                )}
                {activeSpaceMetadata?.type !== 'PERSONAL' && (
                  <button
                    onClick={() => setIsBountyLinkingOpen(prev => !prev)}
                    className={cx(
                      'group inline-flex items-center gap-1.5 rounded border px-2 py-2 text-button font-normal transition-colors',
                      'border-grey-02 bg-white text-text hover:border-text'
                    )}
                  >
                    <Gem color="purple" />
                    {selectedBountyIds.size > 0 ? <span>{selectedBountyIds.size}</span> : <span>Link to bounty</span>}
                  </button>
                )}
                {canChoosePath && (
                  <ProposalPathSelector
                    votingMode={votingMode}
                    onChange={setVotingMode}
                    votingSettings={activeSpaceVotingSettings}
                    isFastPathRestricted={isFastPathRestricted}
                  />
                )}
                {linkTargetLookupFailed && (
                  <div className="flex items-center gap-2 text-metadataMedium text-grey-04">
                    <span>Couldn’t verify linked edits</span>
                    <SmallButton onClick={() => void retryLinkTargetLookup()}>Retry</SmallButton>
                  </div>
                )}
                <Button
                  variant="primary"
                  onClick={handleSubmit}
                  disabled={
                    !isReadyToPublish ||
                    isPublishing ||
                    isPublishGatedByPendingSetup ||
                    isResolvingLinkTargets ||
                    linkTargetLookupFailed
                  }
                >
                  <Pending isPending={isPublishing}>{publishButtonLabel}</Pending>
                </Button>
              </div>
            )}
          </div>
          <div className="flex grow overflow-hidden">
            {hasRemainingSpaces ? (
              <div className="flex min-w-0 flex-1 flex-col gap-2 overflow-hidden">
                <div className="px-2">
                  <div
                    ref={proposalNameSectionRef}
                    className="rounded-lg border border-grey-02 bg-white px-6 pt-10 pb-0"
                  >
                    <div className="relative mx-auto w-full max-w-[1350px] shrink-0">
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1">
                          <div className="text-body">Proposal name</div>
                          <input
                            ref={proposalNameRef}
                            type="text"
                            value={rawProposalName}
                            onChange={e => handleProposalNameChange(e.target.value)}
                            placeholder="Name your proposal..."
                            className="w-full bg-transparent text-[40px] font-semibold text-text placeholder:text-grey-02 focus:outline-none"
                          />
                        </div>
                        {hasVisibleEntities && (
                          <div className="flex shrink-0 items-center gap-2 pt-2">
                            {isPartialPublish && <SmallButton onClick={selectAllEntities}>Select all</SmallButton>}
                            {hasSelectedEntities && (
                              <SmallButton onClick={unselectAllEntities}>Unselect all</SmallButton>
                            )}
                            {hasSelectedEntities && (
                              <SmallButton onClick={discardSelectedEntities}>Discard selected</SmallButton>
                            )}
                          </div>
                        )}
                      </div>
                      {hasVisibleEntities && (
                        <div className="mt-8 flex items-center justify-between gap-4 border-t border-grey-02 py-4">
                          <Text variant="metadata" color="grey-04">
                            {selectedEntityCount} of {totalEntityCount} {totalEntityCount === 1 ? 'entity' : 'entities'}{' '}
                            selected · {selectedChangeCount} {selectedChangeCount === 1 ? 'change' : 'changes'}
                          </Text>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
                <div className="grow overflow-hidden px-2 pb-2">
                  <div
                    ref={scrollContainerRef}
                    className="h-full overflow-y-auto rounded-lg border border-grey-02 bg-white"
                  >
                    {isLoadingChanges ? (
                      <div className="px-6 py-6">
                        <div className="relative mx-auto w-full max-w-[1350px] shrink-0">
                          <div className="mb-4 flex items-center gap-3">
                            <Skeleton className="h-8 w-8" />
                            <Skeleton className="h-6 w-48" />
                          </div>
                          <div className="mb-4 grid grid-cols-2 gap-20">
                            <Skeleton className="h-4 w-20" />
                            <Skeleton className="h-4 w-28" />
                          </div>
                          <div className="space-y-4">
                            <div className="grid grid-cols-2 gap-20">
                              <Skeleton className="h-24 w-full" />
                              <Skeleton className="h-24 w-full" />
                            </div>
                            <div className="grid grid-cols-2 gap-20">
                              <Skeleton className="h-16 w-full" />
                              <Skeleton className="h-16 w-full" />
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : !hasVisibleEntities ? (
                      <div className="px-6 py-6">
                        <div className="relative mx-auto w-full max-w-[1350px] shrink-0 py-12 text-center">
                          <Text as="p" variant="body" className="text-grey-04">
                            No changes to review. Make some edits to see them here.
                          </Text>
                        </div>
                      </div>
                    ) : (
                      <div style={{ height: rowVirtualizer.getTotalSize(), position: 'relative' }}>
                        {rowVirtualizer.getVirtualItems().map(virtualRow => {
                          const entity = visibleEntities[virtualRow.index];
                          return (
                            <div
                              key={entity.entityId}
                              data-index={virtualRow.index}
                              ref={node => rowVirtualizer.measureElement(node)}
                              style={{
                                position: 'absolute',
                                top: 0,
                                left: 0,
                                width: '100%',
                                transform: `translateY(${virtualRow.start}px)`,
                              }}
                            >
                              <div className="px-6 py-4">
                                <div className="relative mx-auto w-full max-w-[1350px] shrink-0">
                                  <ChangedEntity
                                    entity={entity}
                                    spaceId={activeSpace}
                                    onOpenEntity={handleOpenReviewEntity}
                                    selection={{
                                      isSelected: selectedEntityIds.has(entity.entityId),
                                      onToggle: () => toggleEntitySelection(entity.entityId),
                                      blockedBy: deselectionBlockers.get(entity.entityId) ?? [],
                                      changeCount: changeCountByEntity.get(entity.entityId) ?? 0,
                                      isNew: isNewEntity(entity.entityId),
                                      onDiscard: () =>
                                        discardEntities(new Set([entity.entityId]), entity.name ?? 'The edit'),
                                      isCollapsed: collapsedEntityIds.has(entity.entityId),
                                      onToggleCollapse: () => toggleEntityCollapsed(entity.entityId),
                                    }}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex min-w-0 flex-1" />
            )}
            <BountyLinkingPanel
              isOpen={isBountyLinkingOpen}
              setIsOpen={setIsBountyLinkingOpen}
              selectedBountyIds={selectedBountyIds}
              setSelectedBountyIds={setSelectedBountyIds}
              bounties={bountiesWithSpaceLabels}
            />
          </div>
        </div>
      </SlideUp>
      <ProposalNameTip
        open={proposalNameTipOpen}
        dismiss={dismissProposalNameTip}
        anchorRef={proposalNameSectionRef}
        slideUpEnterSettled={slideUpEnterSettled}
      />
    </>
  );
};
