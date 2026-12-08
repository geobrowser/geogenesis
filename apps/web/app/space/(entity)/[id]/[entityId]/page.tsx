import { IdUtils } from '@geoprotocol/geo-sdk/lite';

import type { Metadata } from 'next';

import { headers } from 'next/headers';
import { notFound } from 'next/navigation';

import { readWalletSession } from '~/core/auth/server/wallet-session';
import { bountiesEnabledForNetwork, isBountyEntity } from '~/core/bounties/config';
import { EVENT_SCHEMA } from '~/core/community-calls/constants';
import { getRecordingUrls } from '~/core/community-calls/recordings';
import { DebateEntityView } from '~/core/debates/browse/debate-entity-view';
import { DebateRemovedView } from '~/core/debates/browse/debate-removed-view';
import { isDebateEntity } from '~/core/debates/is-debate-entity';
import { sharePlayerEnabled, sharePlayerMetadata } from '~/core/debates/server/share-player';
import { debatePageStillPreloads } from '~/core/debates/speaker-still';
import { originOfHost, topicCardMetadata } from '~/core/graph-explorer/topic-card-metadata';
import { isHiddenEntity } from '~/core/moderation/hidden';
import { firstLine } from '~/core/opengraph';
import { TrackedErrorBoundary } from '~/core/telemetry/tracked-error-boundary';
import {
  isGatedCustomGeoDbEntitySpace,
  resolveGatedSpaceEntityTemplate,
} from '~/core/templates/geodb-spaces-gate.server';
import { Entities } from '~/core/utils/entity';
import { entityBrowseViewFromTypes } from '~/core/utils/entity-browse-view';
import { entityHasOnlyPostType } from '~/core/utils/entity/entities';

import { EmptyErrorComponent } from '~/design-system/empty-error-component';

import { BountyDetailHeader } from '~/partials/bounties/bounty-detail-header';
import { BountyDetailSections } from '~/partials/bounties/bounty-detail-sections';
import { CommunityCallRecording } from '~/partials/community-calls/community-call-recording';

import {
  cachedFetchDebatePageMedia,
  cachedFetchDebateVisibility,
  cachedFetchEntityPage,
  cachedReadDebateVisibility,
} from './cached-fetch-entity';
import DefaultEntityPage from './default-entity-page';
import PostEntityPage from './post-entity-page';
import { ProfileEntityServerContainer } from './profile-entity-server-container';
import { prefetchTopicTemplateQueries } from './topic-template-prefetch';

interface Props {
  params: Promise<{ id: string; entityId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}

/**
 * GEO-3817 experiment, preview deployments only: a debate with a share video unfurls as a playable
 * card (X player card, `og:video`). Here rather than in the layout because `?card=tall` (the video's
 * own 9:16 player instead of 16:9) is a search param, which only a page's metadata can read.
 * Merged over the layout's title and description; the layout's hidden and removed guards are
 * repeated so a withheld debate never gains a playable card.
 */
export async function generateMetadata(props: Props): Promise<Metadata> {
  const params = await props.params;
  if (!IdUtils.isValid(params.id) || !IdUtils.isValid(params.entityId)) return {};

  // GeoDB-migrated spaces set their entity metadata in `layout.tsx` without touching legacy subgraph.
  if (await isGatedCustomGeoDbEntitySpace(params.id)) return {};

  // A Topic's link preview is its topic card (GEO-3880). The layout sets it too, but the segment's
  // `opengraph-image` file is also attached at the page's level and beats the layout's `images`; only
  // `images` set at this level win over it.
  const topic = (await cachedFetchEntityPage(params.entityId, params.id))?.entity ?? null;
  if (topic && !isHiddenEntity(topic) && entityBrowseViewFromTypes(topic.types) === 'topic') {
    const title = topic.name ?? 'Entity';
    return topicCardMetadata({
      topicId: params.entityId,
      spaceId: params.id,
      title,
      description: firstLine(Entities.description(topic.values ?? [])),
      origin: originOfHost((await headers()).get('host')),
    });
  }

  if (!sharePlayerEnabled(params.entityId)) return {};

  const entity = topic;
  if (!entity || isHiddenEntity(entity) || !isDebateEntity(entity.types)) return {};
  if ((await cachedFetchDebateVisibility(params.entityId)) === 'removed') return {};

  const host = (await headers()).get('host');
  if (!host) return {};
  const searchParams = await props.searchParams;

  return (
    sharePlayerMetadata({
      origin: `${host.startsWith('localhost') ? 'http' : 'https'}://${host}`,
      spaceId: params.id,
      debateId: params.entityId,
      media: await cachedFetchDebatePageMedia(params.entityId),
      title: entity.name ?? 'Debate',
      description: firstLine(Entities.description(entity.values ?? [])),
      shape: searchParams.card === 'tall' ? 'tall' : 'wide',
    }) ?? {}
  );
}

export default async function EntityTemplateStrategy(props: Props) {
  const params = await props.params;
  const searchParams = await props.searchParams;

  if (!IdUtils.isValid(params.id) || !IdUtils.isValid(params.entityId)) {
    notFound();
  }

  // Code-split Space entity seam: load only the matched space's entity module (e.g. Travel) so
  // non-matching entity pages never import Travel detail views, queries, or WebGPU maps.
  const customSpace = await resolveGatedSpaceEntityTemplate(params.id);
  if (customSpace) {
    // No hidden-entity moderation here on purpose: public GeoDB spaces are team-controlled for now.
    const mod = await customSpace.loadEntityModule();
    return (
      <TrackedErrorBoundary fallback={<EmptyErrorComponent />}>
        {await mod.renderSpaceEntity({ spaceId: params.id, entityId: params.entityId })}
      </TrackedErrorBoundary>
    );
  }

  const result = await cachedFetchEntityPage(params.entityId, params.id);

  // Withheld entities serve nothing, before any type branch decides how to render them. A hidden
  // debate previously still rendered its title, video, transcript and comment box here, because
  // hiding only ever reached geo-chat and this page reads the graph (GEO-2809). 404 rather than an
  // explanatory page: the same answer an entity that never existed gets, matching how geo-chat's
  // `ensure_debate_readable` already reports one.
  if (isHiddenEntity(result?.entity)) {
    notFound();
  }

  if (result?.entity && entityBrowseViewFromTypes(result.entity.types) === 'person') {
    return <ProfileEntityServerContainer params={params} searchParams={searchParams} />;
  }

  if (entityHasOnlyPostType(result?.entity)) {
    return <PostEntityPage params={params} searchParams={searchParams} />;
  }

  // A Debate is a live video, not a value sheet: browse mode drops you into the debates feed
  // anchored to this debate, and the raw entity page is reserved for edit mode.
  if (isDebateEntity(result?.entity?.types)) {
    // Removal goes through geo-chat only (GEO-2785), so the graph cannot say a debate was removed;
    // geo-chat is asked here, on the server, so a removed debate's video and value sheet never
    // reach the browser — including in edit mode, whose raw entity page carries the video too. An
    // unreachable or ambiguous geo-chat answers `unknown` and the debate renders as before: an
    // outage must not blank every debate. See `fetchDebateVisibility`.
    //
    // The same read's body, and the debate's media readiness fetched beside it, go to the feed so
    // the linked debate can render, on the server too, without its own lookups (GEO-3604).
    const [{ visibility, debate }, media, signedInWallet] = await Promise.all([
      cachedReadDebateVisibility(params.entityId),
      cachedFetchDebatePageMedia(params.entityId),
      readWalletSession(),
    ]);
    if (visibility === 'removed') {
      return <DebateRemovedView spaceId={params.id} debateId={params.entityId} />;
    }

    // The linked debate's stills, named in the HTML so they load while the bundle does: they are
    // the first picture of the debate, before any video (GEO-3604). Same hrefs as the card's `<img>`s.
    const stills = debatePageStillPreloads(params.entityId, media?.artifacts);
    // Same-origin in a dev setup that proxies geo-chat, where there is nothing to warm.
    const stillOrigin = stills[0] && URL.canParse(stills[0]) ? new URL(stills[0]).origin : null;

    return (
      <>
        {stillOrigin && <link rel="preconnect" href={stillOrigin} />}
        {stills.map(href => (
          <link key={href} rel="preload" as="image" href={href} fetchPriority="high" />
        ))}
        <DebateEntityView
          spaceId={params.id}
          debateId={params.entityId}
          seed={{ debate, media, signedIn: signedInWallet !== null }}
          editView={<DefaultEntityPage params={params} searchParams={searchParams} />}
          removedView={<DebateRemovedView spaceId={params.id} debateId={params.entityId} reportOutcome={false} />}
        />
      </>
    );
  }

  // A community call's recording takes the cover slot; its agenda renders below as block content.
  if (result?.entity?.types.some(t => t.id === EVENT_SCHEMA.COMMUNITY_CALL_EVENT_TYPE)) {
    return (
      <DefaultEntityPage
        params={params}
        searchParams={searchParams}
        coverSlot={
          <CommunityCallRecording
            entityId={params.entityId}
            spaceId={params.id}
            serverRecordingUrls={getRecordingUrls(result.entity.relations)}
          />
        }
      />
    );
  }

  // A bounty is an ordinary entity (markdown body, comments, backlinks, edit
  // mode all come from the default page) with its structured facts and
  // curator actions layered into the slots. On a build where bounties are off
  // it degrades to the plain entity page.
  if (bountiesEnabledForNetwork && isBountyEntity(result?.entity?.types)) {
    return (
      <DefaultEntityPage
        params={params}
        searchParams={searchParams}
        notice={<BountyDetailHeader spaceId={params.id} bountyId={params.entityId} />}
        belowBodySlot={<BountyDetailSections spaceId={params.id} bountyId={params.entityId} />}
        // The facts card covers the bounty's structured properties, in read and edit mode alike.
        hideProperties
      />
    );
  }

  // A Topic's sections (Claims, Debates, Sources) are read here and handed to the client, so they are
  // in the HTML rather than drawn seconds after hydration. Started now and never awaited by the page:
  // the template streams them in when they answer. Not in edit mode, which draws the raw entity page
  // instead of the template.
  if (result?.entity && searchParams.edit !== 'true' && entityBrowseViewFromTypes(result.entity.types) === 'topic') {
    return (
      <DefaultEntityPage
        params={params}
        searchParams={searchParams}
        querySeed={prefetchTopicTemplateQueries({
          topicId: params.entityId,
          spaceId: params.id,
          topic: result.entity,
        })}
      />
    );
  }

  return <DefaultEntityPage params={params} searchParams={searchParams} />;
}
