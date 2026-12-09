import { IdUtils, SystemIds } from '@geoprotocol/geo-sdk/lite';

import * as React from 'react';

import type { Metadata } from 'next';

import { notFound } from 'next/navigation';

import { fetchShownPropertyEntitiesForBlocks } from '~/core/blocks/data/fetch-block-shown-properties';
import { fetchCollectionItemsForBlocks } from '~/core/blocks/data/fetch-collection-items';
import { RouteEditorProvider, type Tabs } from '~/core/state/editor/editor-provider';
import { EntityStoreProvider } from '~/core/state/entity-page-store/entity-store-provider';
import { TrackedErrorBoundary } from '~/core/telemetry/tracked-error-boundary';
import { resolveGatedSpaceTemplate } from '~/core/templates/geodb-spaces-gate.server';
import { SpaceAppChatProvider } from '~/core/templates/space-app/space-app-chat';
import { firstSearchParamValue } from '~/core/utils/search-params';
import { Spaces } from '~/core/utils/space';
import { sortRelations } from '~/core/utils/utils';

import { EmptyErrorComponent } from '~/design-system/empty-error-component';
import { Skeleton } from '~/design-system/skeleton';
import { Spacer } from '~/design-system/spacer';

import { Editor } from '~/partials/editor/lazy-editor';
import { BacklinksServerContainer } from '~/partials/entity-page/backlinks-server-container';
import { EntityPageContentContainer } from '~/partials/entity-page/entity-page-content-container';
import { ToggleEntityPage } from '~/partials/entity-page/toggle-entity-page';
import { PersonalSpaceProfile } from '~/partials/profile/personal-space-profile';
import { SubtopicGalleryServerContainer } from '~/partials/space-page/subtopic-gallery-server-container';

import { cachedFetchEntitiesBatch, cachedFetchEntityPage } from '../../(entity)/[id]/[entityId]/cached-fetch-entity';
import { cachedFetchSpace } from '../cached-fetch-space';
import { generateSpaceMetadata } from './space-metadata';
import { SpaceOverviewBody, SpaceTopicExploreBody } from './space-overview-body';

interface Props {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ tabId?: string | string[]; tab?: string | string[] }>;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  return generateSpaceMetadata((await props.params).id);
}

export default async function SpacePage(props0: Props) {
  const params = await props0.params;
  const searchParams = (await props0.searchParams) ?? {};
  const spaceId = params.id;
  // First value, not "only if there is exactly one". Reading this as `typeof === 'string'` turned a
  // repeated `?tabId=a&tabId=b` into `undefined`, which reads as Overview and opens the rail on
  // what the rest of the page treats as a tab — the client half never agreed, since
  // `useSearchParams().get()` returns the first value, and that is how the gallery this replaces
  // knew to hide itself.
  const tabId = firstSearchParamValue(searchParams.tabId);

  if (!IdUtils.isValid(spaceId)) {
    notFound();
  }

  // Code-split Space template seam: load only the matched space module (e.g. Travel) so other
  // spaces and pages never import its queries, views, or WebGPU map bundle.
  const customSpace = await resolveGatedSpaceTemplate(spaceId);
  if (customSpace) {
    const spaceModule = await customSpace.loadHomeModule();
    const initialTab = firstSearchParamValue(searchParams.tab);
    // The app's linked Gaia space, if any, backs its social bar and Chat tab.
    const { gaiaSpaceId } = customSpace;
    const gaiaSpace = gaiaSpaceId ? cachedFetchSpace(gaiaSpaceId).catch(() => null) : null;
    const home = await spaceModule.renderSpaceHome({ spaceId, initialTab, gaiaSpace });
    return (
      <TrackedErrorBoundary fallback={<EmptyErrorComponent />}>
        {gaiaSpaceId ? <SpaceAppChatProvider gaiaSpaceId={gaiaSpaceId}>{home}</SpaceAppChatProvider> : home}
      </TrackedErrorBoundary>
    );
  }

  const space = await cachedFetchSpace(spaceId);

  // A personal space with a person on it gets the profile page. The person is
  // `space.entity` — `topic ?? page` — because plenty of these carry the person
  // on `page` with `topicId` still null. See `isPersonProfileSpace`.
  if (space && Spaces.isPersonProfileSpace(space)) {
    return <PersonalSpaceBody space={space} topicEntityId={space.entity.id} tabId={tabId} />;
  }

  // Left on `hasExternalTopic` deliberately, dead though it is: that predicate
  // cannot return true for a space whose topic resolved — `SpaceDto` builds
  // `entity` from `topic ?? page`, so the comparison is always false — which
  // means this branch never fires for the DAO spaces it was written for. Waking
  // it is a change to every one of them, not a side effect of the profile work.
  // See `topic-predicates.test.ts`.
  if (Spaces.hasExternalTopic(space)) {
    return <TopicEntityBody spaceId={spaceId} topicEntityId={space.topicId} />;
  }

  // A Topic-typed home opens on the topic's Explore feed, as a topic page does; the authored page
  // it would otherwise open on moves to its own Overview route. An authored tab is still the tab.
  if (!tabId && Spaces.isTopicHomeSpace(space)) {
    return <SpaceTopicExploreBody spaceId={spaceId} spaceTopicId={space.entity.id} />;
  }

  return <SpaceOverviewBody space={space} spaceId={spaceId} tabId={tabId} />;
}

/**
 * A personal space, as a profile (GEO-2859).
 *
 * The main column only. The header above it and the rail beside it are both
 * assembled in the layout, so they persist across every tab rather than
 * appearing and vanishing with this page — see `profileRail` there.
 *
 * The layout's providers already carry this entity: for a profile the space's
 * own `entity` *is* the topic, so `RouteEditorProvider` up there is holding the
 * person's blocks and tabs, and a second set here would be the same data twice.
 */
async function PersonalSpaceBody({
  space,
  topicEntityId,
  tabId,
}: {
  space: NonNullable<Awaited<ReturnType<typeof cachedFetchSpace>>>;
  topicEntityId: string;
  /** An authored tab, when one is open. Its content replaces the profile. */
  tabId: string | undefined;
}) {
  const spaceId = space.id;

  // An authored tab is a page this person wrote, not a view of their profile.
  // Rendering Experience and Education underneath it said the tab was a section
  // of the profile rather than a tab beside it.
  if (tabId) {
    return (
      <React.Suspense fallback={null}>
        <Editor spaceId={spaceId} shouldHandleOwnSpacing />
      </React.Suspense>
    );
  }

  return (
    <>
      <PersonalSpaceProfile spaceId={spaceId} personEntityId={topicEntityId} />

      <Spacer height={40} />

      <React.Suspense fallback={null}>
        <Editor spaceId={spaceId} shouldHandleOwnSpacing />
      </React.Suspense>

      {/*
       * No properties panel. Every property it would list is already on this
       * page in a form a reader understands — the types in the rail, the links
       * beside them, the history in its own sections — and the raw table
       * underneath them says the same things again in the graph's vocabulary
       * rather than a person's.
       */}
      <Spacer height={40} />

      <TrackedErrorBoundary fallback={<EmptyErrorComponent />}>
        <React.Suspense fallback={<div />}>
          <BacklinksServerContainer entityId={topicEntityId} />
        </React.Suspense>
      </TrackedErrorBoundary>
    </>
  );
}

async function TopicEntityBody({ spaceId, topicEntityId }: { spaceId: string; topicEntityId: string }) {
  const topic = await getTopicEntityData(spaceId, topicEntityId);

  return (
    <EntityStoreProvider id={topicEntityId} spaceId={spaceId}>
      <RouteEditorProvider
        id={topicEntityId}
        spaceId={spaceId}
        initialBlocks={topic.blocks}
        initialBlockRelations={topic.blockRelations}
        initialTabs={topic.tabs}
        initialCollectionItems={topic.initialCollectionItems}
      >
        <EntityPageContentContainer>
          <React.Suspense fallback={<SubtopicGallerySkeleton />}>
            <SubtopicGalleryServerContainer spaceId={spaceId} />
          </React.Suspense>
          <React.Suspense fallback={null}>
            <Editor spaceId={spaceId} shouldHandleOwnSpacing />
          </React.Suspense>
          <Spacer height={24} />
          <ToggleEntityPage id={topicEntityId} spaceId={spaceId} />
          <Spacer height={40} />
          <TrackedErrorBoundary fallback={<EmptyErrorComponent />}>
            <React.Suspense fallback={<div />}>
              <BacklinksServerContainer entityId={topicEntityId} />
            </React.Suspense>
          </TrackedErrorBoundary>
        </EntityPageContentContainer>
      </RouteEditorProvider>
    </EntityStoreProvider>
  );
}

async function getTopicEntityData(spaceId: string, topicEntityId: string) {
  const result = await cachedFetchEntityPage(topicEntityId, spaceId);
  const entity = result?.entity;

  if (!entity) {
    return {
      blocks: [],
      blockRelations: [],
      tabs: {},
      initialCollectionItems: {},
    };
  }

  const blockRelations = entity.relations.filter(r => r.type.id === SystemIds.BLOCKS);
  const blockEntityIds = blockRelations.map(r => r.toEntity.id);
  const blockRelationEntityIds = blockRelations.map(r => r.entityId).filter(Boolean);
  const allBlockIds = [...new Set([...blockEntityIds, ...blockRelationEntityIds])];
  const blocks = allBlockIds.length > 0 ? await cachedFetchEntitiesBatch(allBlockIds, spaceId) : [];

  const tabRelations = entity.relations.filter(r => r.type.id === SystemIds.TABS_PROPERTY);
  const tabIds = sortRelations(tabRelations).map(r => r.toEntity.id);
  const fetchedTabEntities = tabIds.length > 0 ? await cachedFetchEntitiesBatch(tabIds, spaceId) : [];
  const tabEntityMap = new Map(fetchedTabEntities.map(e => [e.id, e]));
  const tabEntities = tabIds.map(id => tabEntityMap.get(id)).filter((e): e is NonNullable<typeof e> => e != null);

  const tabBlocks = await Promise.all(
    tabEntities.map(async entity => {
      const tabBlockRelations = entity.relations.filter(r => r.type.id === SystemIds.BLOCKS);
      const tabBlockEntityIds = tabBlockRelations.map(r => r.toEntity.id);
      const tabBlockRelationEntityIds = tabBlockRelations.map(r => r.entityId).filter(Boolean);
      const allTabBlockIds = [...new Set([...tabBlockEntityIds, ...tabBlockRelationEntityIds])];
      return allTabBlockIds.length > 0 ? await cachedFetchEntitiesBatch(allTabBlockIds, spaceId) : [];
    })
  );

  const tabs: Tabs = {};
  tabEntities.forEach((entity, index) => {
    tabs[entity.id] = { entity, blocks: tabBlocks[index] };
  });

  const allBlocks = [...blocks, ...tabBlocks.flat()];
  const allBlockRelations = [
    ...blockRelations,
    ...tabEntities.flatMap(tabEntity => tabEntity.relations.filter(r => r.type.id === SystemIds.BLOCKS)),
  ];
  const [initialCollectionItems, shownPropertyEntities] = await Promise.all([
    fetchCollectionItemsForBlocks(allBlocks, cachedFetchEntitiesBatch, spaceId, allBlockRelations),
    fetchShownPropertyEntitiesForBlocks(allBlocks, cachedFetchEntitiesBatch),
  ]);

  // Shown-column properties ride along with the blocks so the editor hydrates them in the same
  // pass — a gallery needs the dimensions on them to size its cards on the first paint.
  return { blocks: [...blocks, ...shownPropertyEntities], blockRelations, tabs, initialCollectionItems };
}

const SubtopicGallerySkeleton = () => {
  return (
    <>
      <div className="h-10" />
      <div className="grid grid-cols-3 gap-x-4 gap-y-6 mobile:grid-cols-2" aria-hidden>
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex flex-col gap-3 rounded-[17px] p-1">
            <Skeleton className="aspect-2/1 w-full rounded-lg" />
            <div className="px-1">
              <Skeleton className="h-5 w-2/3 rounded" />
            </div>
          </div>
        ))}
      </div>
      <Spacer height={40} />
    </>
  );
};

export type SpacePageType = 'person' | 'company' | 'nonprofit';
