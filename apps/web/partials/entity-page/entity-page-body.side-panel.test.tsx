import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { TOPIC_TYPE_ID } from '~/core/constants';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { ENTITY_TEMPLATE_REGISTRY } from '~/core/templates/registry';

import { EntityPageBody } from './entity-page-body';

const mocks = vi.hoisted(() => ({
  actions: null as Record<string, unknown> | null,
  commentSection: null as Record<string, unknown> | null,
  cover: null as Record<string, unknown> | null,
  entity: { id: 'entity-1', types: [] as { id: string }[] },
  heading: null as Record<string, unknown> | null,
  editing: false,
  isLoadingSpace: false,
  claimPage: null as Record<string, unknown> | null,
  topicPage: null as Record<string, unknown> | null,
  liveClaimPage: null as Record<string, unknown> | null,
  liveTopicPage: null as Record<string, unknown> | null,
  liveEventPage: null as Record<string, unknown> | null,
  liveNewsStoryPage: null as Record<string, unknown> | null,
  liveSourcePage: null as Record<string, unknown> | null,
  livePostPage: null as Record<string, unknown> | null,
  entityTemplatesV2: true,
  exploreRedesign: false,
  claimDebatePage: null as Record<string, unknown> | null,
  claimDebatePageMounts: 0,
  pathname: '/space/space-1/entity-1' as string | null,
  entityMediaUrl: null as string | null,
  previewImageUrl: null as string | null,
  space: null as { type: string; entity: { id: string; types: { id: string }[] } } | null,
}));

// Follow (GEO-3236) writes through the account and reads follows; both have their own suites.
vi.mock('~/core/follows/follow-button', () => ({ FollowButton: () => null }));
vi.mock('~/core/follows/person-follow-counts', () => ({
  usePersonFollowerCount: () => null,
  usePersonFollowers: () => null,
}));

vi.mock('~/core/hooks/use-user-is-editing', () => ({ useUserIsEditing: () => mocks.editing }));
vi.mock('~/core/state/feature-flags', () => ({
  useFeatureFlag: (id: string) =>
    id === 'entityTemplatesV2' ? mocks.entityTemplatesV2 : id === 'exploreRedesign' ? mocks.exploreRedesign : false,
}));
vi.mock('next/navigation', async importOriginal => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: () => mocks.pathname,
}));
vi.mock('~/core/claims/page/lazy-claim-debate-page', () => ({
  ClaimDebatePage: (props: Record<string, unknown>) => {
    mocks.claimDebatePage = props;
    React.useEffect(() => {
      mocks.claimDebatePageMounts += 1;
    }, []);
    return <div data-testid="claim-debate-page" />;
  },
}));
vi.mock('~/core/templates/views', () => ({
  LiveClaimTemplateView: (props: Record<string, unknown>) => {
    mocks.liveClaimPage = props;
    return <div data-testid="live-claim-template">{props.footer as React.ReactNode}</div>;
  },
  LiveTopicTemplateView: (props: Record<string, unknown>) => {
    mocks.liveTopicPage = props;
    return <div data-testid="live-topic-template">{props.footer as React.ReactNode}</div>;
  },
  StreamedLiveTopicTemplateView: (props: Record<string, unknown>) => {
    mocks.liveTopicPage = props;
    return <div data-testid="live-topic-template">{props.footer as React.ReactNode}</div>;
  },
  LiveEventTemplateView: (props: Record<string, unknown>) => {
    mocks.liveEventPage = props;
    return <div data-testid="live-event-template">{props.footer as React.ReactNode}</div>;
  },
  LiveNewsStoryTemplateView: (props: Record<string, unknown>) => {
    mocks.liveNewsStoryPage = props;
    return <div data-testid="live-news-story-template">{props.footer as React.ReactNode}</div>;
  },
  LiveSourceTemplateView: (props: Record<string, unknown>) => {
    mocks.liveSourcePage = props;
    return <div data-testid="live-source-template">{props.footer as React.ReactNode}</div>;
  },
  LivePostTemplateView: (props: Record<string, unknown>) => {
    mocks.livePostPage = props;
    return <div data-testid="live-post-template">{props.footer as React.ReactNode}</div>;
  },
  LivePodcastShowTemplateView: (props: Record<string, unknown>) => (
    <div data-testid="live-podcast-template">{props.footer as React.ReactNode}</div>
  ),
  LivePodcastEpisodeTemplateView: (props: Record<string, unknown>) => (
    <div data-testid="live-episode-template">{props.footer as React.ReactNode}</div>
  ),
}));
// Node's built-in localStorage shim can shadow jsdom with a partial object. This
// layout test only reaches the pending-space atom through transitive UI imports.
vi.mock('~/core/state/pending-personal-space', () => ({
  usePendingPersonalSpace: () => ({ isPending: false, pending: null }),
  pendingPersonalSpaceId: (topicId: string) => `pending:${topicId}`,
  isPendingPersonalSpaceId: () => false,
  PENDING_PERSONAL_SPACE_PREFIX: 'pending:',
}));
vi.mock('~/core/sync/use-store', () => ({
  useQueryEntity: () => ({ entity: mocks.entity, isLoading: false }),
}));
// `useCustomBrowseView` asks for the space to tell a person's profile from an
// ordinary entity. This file renders without a QueryClient on purpose — it is
// about the header row, not about data — so the space is stubbed like the rest.
vi.mock('~/core/hooks/use-space', () => ({
  useSpace: () => ({ space: mocks.space, isLoading: mocks.isLoadingSpace }),
}));
vi.mock('~/core/utils/use-entity-media', () => ({
  useEntityMediaUrl: () => mocks.entityMediaUrl,
  useImageUrlFromEntity: () => mocks.previewImageUrl,
}));

vi.mock('~/partials/entity-page/entity-page-actions', () => ({
  EntityPageActions: (props: Record<string, unknown>) => {
    mocks.actions = props;
    return <div data-testid="actions" />;
  },
}));
vi.mock('~/partials/entity-page/entity-page-metadata-header', () => ({
  EntityPageMetadataHeader: () => <div data-testid="metadata" />,
}));
vi.mock('~/partials/entity-page/editable-entity-header', () => ({
  EditableHeading: (props: Record<string, unknown>) => {
    mocks.heading = props;
    return <div data-testid="title" />;
  },
}));
vi.mock('~/partials/entity-page/entity-page-inline-description', () => ({
  EntityPageInlineDescription: () => <div data-testid="description" />,
  ENTITY_DESCRIPTION_MAX_LINES: 3,
}));
vi.mock('~/partials/profile/person-profile-view', () => ({
  PersonProfileView: () => <div data-testid="person-profile" />,
}));
vi.mock('~/partials/profile/personal-space-profile', () => ({
  PersonalSpaceHeadline: () => <div data-testid="profile-headline" />,
}));
vi.mock('~/partials/profile/personal-space-tagline', () => ({
  PersonalSpaceTagline: () => <div data-testid="profile-tagline" />,
}));

// Everything below the header row. Each reaches for the sync engine, the editor or geo-chat, and
// none of it is what this file asserts.
vi.mock('~/partials/entity-page/entity-page-cover', () => ({
  EntityPageCover: (props: Record<string, unknown>) => {
    mocks.cover = props;
    return <div data-testid="cover" />;
  },
}));
vi.mock('~/partials/entity-page/entity-page-content-container', () => ({
  EntityPageContentContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('~/partials/entity-page/entity-tabs', () => ({ EntityTabs: () => null }));
vi.mock('~/partials/entity-page/toggle-entity-page', () => ({
  ToggleEntityPage: () => <div data-testid="properties" />,
}));
vi.mock('~/partials/entity-page/automatic-mode-toggle', () => ({
  AutomaticModeToggle: () => <div data-testid="automatic-mode-toggle" />,
}));
vi.mock('~/partials/entity-page/backlinks-client-container', () => ({
  BacklinksClientContainer: () => <div data-testid="backlinks" />,
}));
vi.mock('~/partials/entity-page/type-schema-inline', () => ({ TypeSchemaInline: () => null }));
vi.mock('~/partials/entity-page/entity-page-header', () => ({
  EntityPageHeader: () => <div data-testid="generic-entity-header" />,
}));
vi.mock('~/partials/editor/lazy-editor', () => ({ Editor: () => <div data-testid="block-editor" /> }));
vi.mock('~/partials/comments/comments-section', () => ({
  CommentSection: (props: Record<string, unknown>) => {
    mocks.commentSection = props;
    return null;
  },
}));
vi.mock('~/core/claims/browse/claim-page-view', async importOriginal => ({
  resolveClaimTab: (await importOriginal<typeof import('~/core/claims/browse/claim-page-view')>()).resolveClaimTab,
  CLAIM_PAGE_CONTENT_INSET_CLASS: 'claim-content-inset',
  CLAIM_PAGE_CONTENT_MAX_WIDTH: 720,
  ClaimPageView: (props: Record<string, unknown>) => {
    mocks.claimPage = props;
    return <div data-testid="claim-page">{props.footer as React.ReactNode}</div>;
  },
}));
vi.mock('~/core/topics/browse/topic-page-view', () => ({
  TOPIC_PAGE_CONTENT_INSET_CLASS: 'topic-content-inset',
  TOPIC_PAGE_CONTENT_MAX_WIDTH: 720,
  TopicPageView: (props: Record<string, unknown>) => {
    mocks.topicPage = props;
    return <div data-testid="topic-page">{props.footer as React.ReactNode}</div>;
  },
}));

const SHARED = {
  entityId: 'entity-1',
  spaceId: 'space-1',
  initialTabRelations: [],
  tabEntities: [],
  avatarUrl: null,
  coverUrl: null,
};

function renderPanel(overrides?: { isRelationPage?: boolean; previewName?: string | null }) {
  return render(<EntityPageBody variant="sidePanel" {...SHARED} {...overrides} />);
}

beforeEach(() => {
  mocks.actions = null;
  mocks.commentSection = null;
  mocks.cover = null;
  mocks.entity = { id: 'entity-1', types: [] };
  mocks.heading = null;
  mocks.editing = false;
  mocks.claimPage = null;
  mocks.topicPage = null;
  mocks.liveClaimPage = null;
  mocks.liveTopicPage = null;
  mocks.liveEventPage = null;
  mocks.liveNewsStoryPage = null;
  mocks.liveSourcePage = null;
  mocks.livePostPage = null;
  mocks.entityTemplatesV2 = true;
  mocks.exploreRedesign = false;
  mocks.claimDebatePage = null;
  mocks.claimDebatePageMounts = 0;
  mocks.pathname = '/space/space-1/entity-1';
  mocks.entityMediaUrl = null;
  mocks.previewImageUrl = null;
  mocks.isLoadingSpace = false;
  mocks.space = null;
});

afterEach(cleanup);

/**
 * A relation page is the side panel opened on a relation itself rather than on an entity. It hides
 * type metadata and voting, because a relation has neither to show.
 *
 * On master this worked by accident of layout: the menu and history lived in `EditableHeading`,
 * which the side panel rendered outside the gate, so a relation page kept them. Extracting
 * `EntityPageActions` moved them next to the metadata header and under its gate, and relation
 * pages lost both — a regression this PR introduced and then fixed in 640fc513d.
 *
 * The gate answers "is there type metadata to show", which is a different question from "can this
 * entity be acted on". Nothing enforced that split before; this does.
 */
describe('EntityPageBody relation side panel', () => {
  it('keeps the menu and history on a relation page', () => {
    renderPanel({ isRelationPage: true });

    expect(screen.getByTestId('actions')).toBeInTheDocument();
    expect(mocks.actions).toMatchObject({ entityId: 'entity-1', spaceId: 'space-1' });
  });

  it('hides the type metadata and the vote controls on a relation page', () => {
    renderPanel({ isRelationPage: true });

    expect(screen.queryByTestId('metadata')).toBeNull();
    expect(mocks.actions).toMatchObject({ isVoteable: false });
  });

  it('drops the description on a relation page too', () => {
    renderPanel({ isRelationPage: true });

    expect(screen.queryByTestId('description')).toBeNull();
  });

  it('shows metadata and voting on an ordinary entity panel', () => {
    renderPanel({ isRelationPage: false });

    expect(screen.getByTestId('metadata')).toBeInTheDocument();
    expect(screen.getByTestId('description')).toBeInTheDocument();
    expect(mocks.actions).toMatchObject({ isVoteable: true });
  });

  it('identifies debate comments from the generic entity footer', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: DEBATE_TYPE_ID }] };

    renderPanel();

    expect(mocks.commentSection).toMatchObject({
      entityId: 'entity-1',
      spaceId: 'space-1',
      targetEntityType: 'debate',
    });
  });

  it('puts profile actions beside the name and hides Person and Space types', () => {
    const personType = { id: SystemIds.PERSON_TYPE };
    mocks.entity = { id: 'entity-1', types: [personType] };
    mocks.space = { type: 'PERSONAL', entity: { id: 'entity-1', types: [personType] } };

    renderPanel();

    expect(screen.getByTestId('person-profile')).toBeInTheDocument();
    expect(screen.queryByTestId('metadata')).toBeNull();
    expect(screen.getByTestId('title').parentElement?.parentElement).toContainElement(screen.getByTestId('actions'));
    // Name, tagline, roles — and no description at all: a person's bio is shown and edited in
    // their About tab here, the same card the space route puts in its rail.
    expect(
      screen.getByTestId('profile-tagline').compareDocumentPosition(screen.getByTestId('profile-headline')) & 4
    ).toBe(4);
    expect(screen.queryByTestId('description')).toBeNull();
    expect(screen.getByTestId('person-profile').parentElement).toHaveClass('mt-6');
    // GEO-3236: a profile is followed, not voted on, so Follow leads the actions and the votes go.
    expect(mocks.actions).toMatchObject({ isVoteable: false, compact: true });
    expect((mocks.actions as { leading?: unknown }).leading).toBeTruthy();
  });

  it('withholds generic-only chrome while the Person space lookup is pending', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: SystemIds.PERSON_TYPE }] };
    mocks.isLoadingSpace = true;

    renderPanel();

    // The identity shared by both outcomes remains visible; metadata and
    // actions cannot be placed correctly until the space identifies a profile.
    expect(screen.getByTestId('title')).toBeInTheDocument();
    expect(screen.getByTestId('description')).toBeInTheDocument();
    expect(screen.queryByTestId('metadata')).toBeNull();
    expect(screen.queryByTestId('actions')).toBeNull();
    expect(screen.queryByTestId('profile-headline')).toBeNull();
    expect(screen.queryByTestId('person-profile')).toBeNull();
    expect(mocks.actions).toBeNull();
  });

  // The title is outside the gate entirely — a relation page is still titled.
  it('titles a relation page from the preview name', () => {
    renderPanel({ isRelationPage: true, previewName: 'Preview name' });

    expect(screen.getByTestId('title')).toBeInTheDocument();
    expect(mocks.heading).toMatchObject({ entityId: 'entity-1', spaceId: 'space-1', fallbackName: 'Preview name' });
  });
});

describe('EntityPageBody claim side panel', () => {
  it('renders LiveClaimTemplateView without duplicating EntityPageCover when entityTemplatesV2 is enabled', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: CLAIM_TYPE_ID }] };

    render(
      <EntityPageBody
        variant="sidePanel"
        {...SHARED}
        avatarUrl="https://example.com/avatar.png"
        coverUrl="https://example.com/cover.png"
      />
    );

    expect(screen.queryByTestId('cover')).not.toBeInTheDocument();
    expect(screen.getByTestId('live-claim-template')).toBeInTheDocument();
    expect(mocks.liveClaimPage).toMatchObject({
      entityId: 'entity-1',
      spaceId: 'space-1',
      serverCoverUrl: 'https://example.com/cover.png',
      compact: true,
    });
  });

  it('shows both configured claim images above the legacy custom view when entityTemplatesV2 is disabled', () => {
    mocks.entityTemplatesV2 = false;
    mocks.entity = { id: 'entity-1', types: [{ id: CLAIM_TYPE_ID }] };

    render(
      <EntityPageBody
        variant="sidePanel"
        {...SHARED}
        avatarUrl="https://example.com/avatar.png"
        coverUrl="https://example.com/cover.png"
      />
    );

    expect(screen.getByTestId('cover')).toBeInTheDocument();
    expect(screen.getByTestId('claim-page')).toBeInTheDocument();
    expect(mocks.cover).toMatchObject({
      avatarUrl: 'https://example.com/avatar.png',
      coverUrl: 'https://example.com/cover.png',
      compact: true,
      withAvatar: true,
      contentMaxWidth: 720,
      contentInsetClassName: 'claim-content-inset',
    });
  });

  it('does not render a cover or preview fallback as the claim avatar in legacy mode', () => {
    mocks.entityTemplatesV2 = false;
    mocks.entity = { id: 'entity-1', types: [{ id: CLAIM_TYPE_ID }] };
    mocks.entityMediaUrl = 'https://example.com/cover-fallback.png';
    mocks.previewImageUrl = 'https://example.com/preview-fallback.png';

    render(
      <EntityPageBody
        variant="sidePanel"
        {...SHARED}
        coverUrl="https://example.com/cover.png"
        previewImageUrl="image-entity-id"
      />
    );

    expect(mocks.cover).toMatchObject({
      avatarUrl: null,
      coverUrl: 'https://example.com/cover.png',
      withAvatar: true,
    });
  });

  it('does not render a cover or preview fallback as a person avatar either', () => {
    const personType = { id: SystemIds.PERSON_TYPE };
    mocks.entity = { id: 'entity-1', types: [personType] };
    mocks.space = { type: 'PERSONAL', entity: { id: 'entity-1', types: [personType] } };
    mocks.entityMediaUrl = 'https://example.com/cover-fallback.png';
    mocks.previewImageUrl = 'https://example.com/preview-fallback.png';

    render(
      <EntityPageBody
        variant="sidePanel"
        {...SHARED}
        coverUrl="https://example.com/cover.png"
        previewImageUrl="image-entity-id"
      />
    );

    expect(mocks.cover).toMatchObject({
      avatarUrl: null,
      coverUrl: 'https://example.com/cover.png',
      withAvatar: true,
    });
  });

  it('opens the standard entity editor for a claim while editing', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: CLAIM_TYPE_ID }] };
    mocks.editing = true;

    render(<EntityPageBody variant="sidePanel" {...SHARED} />);

    expect(screen.queryByTestId('claim-page')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-claim-template')).not.toBeInTheDocument();
    expect(screen.getByTestId('title')).toBeInTheDocument();
    expect(screen.getByTestId('block-editor')).toBeInTheDocument();
    expect(screen.getByTestId('properties')).toBeInTheDocument();
  });

  it('mounts route edit initialization before the claim is already editing', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: CLAIM_TYPE_ID }] };

    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.getByTestId('automatic-mode-toggle')).toBeInTheDocument();
    expect(screen.getByTestId('live-claim-template')).toBeInTheDocument();
    expect(screen.queryByTestId('properties')).not.toBeInTheDocument();
  });

  it('mounts the same route edit initialization for the Topic custom surface', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: TOPIC_TYPE_ID }] };

    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.getByTestId('live-topic-template')).toBeInTheDocument();
    expect(screen.getByTestId('automatic-mode-toggle')).toBeInTheDocument();
  });

  it('does not mount route edit initialization in the side panel', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: CLAIM_TYPE_ID }] };

    render(<EntityPageBody variant="sidePanel" {...SHARED} />);

    expect(screen.queryByTestId('automatic-mode-toggle')).not.toBeInTheDocument();
  });
});

// GEO-3974: the redesigned claim page replaces the template on the claim route only.
describe('EntityPageBody claim page under exploreRedesign', () => {
  beforeEach(() => {
    mocks.entity = { id: 'entity-1', types: [{ id: CLAIM_TYPE_ID }] };
    mocks.exploreRedesign = true;
  });

  it('renders the claim debate page on the route, with route edit initialization', () => {
    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} coverSlot={<div data-testid="slot" />} />);

    expect(screen.getByTestId('claim-debate-page')).toBeInTheDocument();
    expect(mocks.claimDebatePage).toMatchObject({ claimId: 'entity-1', spaceId: 'space-1' });
    expect(screen.getByTestId('automatic-mode-toggle')).toBeInTheDocument();
    expect(screen.queryByTestId('live-claim-template')).not.toBeInTheDocument();
    expect(screen.queryByTestId('slot')).not.toBeInTheDocument();
  });

  it.each(['claims', 'debates', 'sources', 'topics'])("keeps today's view on the /%s record tab route", tab => {
    mocks.pathname = `/space/space-1/entity-1/${tab}`;
    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.queryByTestId('claim-debate-page')).not.toBeInTheDocument();
    expect(screen.getByTestId('live-claim-template')).toBeInTheDocument();
  });

  it('starts a fresh claim page when the route moves to another claim', () => {
    const { rerender } = render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);
    expect(mocks.claimDebatePageMounts).toBe(1);

    mocks.entity = { id: 'entity-2', types: [{ id: CLAIM_TYPE_ID }] };
    mocks.pathname = '/space/space-1/entity-2';
    rerender(<EntityPageBody variant="route" {...SHARED} entityId="entity-2" serverRelations={[]} />);

    expect(mocks.claimDebatePage).toMatchObject({ claimId: 'entity-2' });
    expect(mocks.claimDebatePageMounts).toBe(2);
  });

  it('keeps the template in the side panel', () => {
    render(<EntityPageBody variant="sidePanel" {...SHARED} />);

    expect(screen.queryByTestId('claim-debate-page')).not.toBeInTheDocument();
    expect(screen.getByTestId('live-claim-template')).toBeInTheDocument();
  });

  it('keeps the standard editor while editing', () => {
    mocks.editing = true;

    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.queryByTestId('claim-debate-page')).not.toBeInTheDocument();
    expect(screen.getByTestId('block-editor')).toBeInTheDocument();
  });

  it('keeps the template with the flag off', () => {
    mocks.exploreRedesign = false;

    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.queryByTestId('claim-debate-page')).not.toBeInTheDocument();
    expect(screen.getByTestId('live-claim-template')).toBeInTheDocument();
    // The redesign's lower sections (GEO-3993) live only inside the claim debate page.
    expect(document.querySelector('[data-claim-page-sections]')).toBeNull();
  });

  // The server can't read the flag, so it renders today's page; the marker lets the app shell lay out
  // the redesigned page's first paint under the head script's mark (GEO-3974).
  it('marks the server HTML of the claim route until hydration, and nowhere else', () => {
    mocks.exploreRedesign = false;
    const route = <EntityPageBody variant="route" {...SHARED} serverRelations={[]} />;

    expect(renderToString(route)).toContain('data-claim-page-pending');
    expect(renderToString(<EntityPageBody variant="sidePanel" {...SHARED} />)).not.toContain('data-claim-page-pending');
    mocks.pathname = '/space/space-1/entity-1/debates';
    expect(renderToString(route)).not.toContain('data-claim-page-pending');

    mocks.pathname = '/space/space-1/entity-1';
    const { container } = render(route);
    expect(screen.getByTestId('live-claim-template')).toBeInTheDocument();
    expect(container.querySelector('[data-claim-page-pending]')).toBeNull();
  });
});

describe('EntityPageBody topic side panel', () => {
  it('renders LiveTopicTemplateView without duplicating EntityPageCover when entityTemplatesV2 is enabled', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: TOPIC_TYPE_ID }] };

    render(
      <EntityPageBody variant="sidePanel" {...SHARED} avatarUrl="ipfs://topic-avatar" coverUrl="ipfs://topic-cover" />
    );

    expect(screen.queryByTestId('cover')).not.toBeInTheDocument();
    expect(screen.getByTestId('live-topic-template')).toBeInTheDocument();
    expect(mocks.liveTopicPage).toMatchObject({
      entityId: 'entity-1',
      spaceId: 'space-1',
      serverCoverUrl: 'ipfs://topic-cover',
      compact: true,
    });
  });

  it('shows both configured topic images above the legacy custom view when entityTemplatesV2 is disabled', () => {
    mocks.entityTemplatesV2 = false;
    mocks.entity = { id: 'entity-1', types: [{ id: TOPIC_TYPE_ID }] };

    render(
      <EntityPageBody variant="sidePanel" {...SHARED} avatarUrl="ipfs://topic-avatar" coverUrl="ipfs://topic-cover" />
    );

    expect(screen.getByTestId('cover')).toBeInTheDocument();
    expect(screen.getByTestId('topic-page')).toBeInTheDocument();
    expect(mocks.cover).toMatchObject({
      avatarUrl: 'ipfs://topic-avatar',
      coverUrl: 'ipfs://topic-cover',
      compact: true,
      withAvatar: true,
      contentMaxWidth: 720,
      contentInsetClassName: 'topic-content-inset',
    });
  });

  it('opens the standard entity editor for a topic while editing', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: TOPIC_TYPE_ID }] };
    mocks.editing = true;

    render(<EntityPageBody variant="sidePanel" {...SHARED} />);

    expect(screen.queryByTestId('topic-page')).not.toBeInTheDocument();
    expect(screen.queryByTestId('live-topic-template')).not.toBeInTheDocument();
    expect(screen.getByTestId('title')).toBeInTheDocument();
    expect(screen.getByTestId('block-editor')).toBeInTheDocument();
    expect(screen.getByTestId('properties')).toBeInTheDocument();
  });
});

/**
 * The claim and topic read views leave out the generic page's "Referenced by" list; editors still
 * need it, and the standard editor they get in edit mode carries it.
 */
describe.each([
  ['claim', CLAIM_TYPE_ID],
  ['topic', TOPIC_TYPE_ID],
])('EntityPageBody %s references', (name, typeId) => {
  it('hides references in read mode', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: typeId }] };

    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.getByTestId(`live-${name}-template`)).toBeInTheDocument();
    expect(screen.queryByTestId('backlinks')).not.toBeInTheDocument();
  });

  it('shows references while editing', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: typeId }] };
    mocks.editing = true;

    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.queryByTestId(`${name}-page`)).not.toBeInTheDocument();
    expect(screen.getByTestId('backlinks')).toBeInTheDocument();
  });

  it('keeps references while editing even when properties are hidden', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: typeId }] };
    mocks.editing = true;

    render(<EntityPageBody variant="sidePanel" {...SHARED} hideProperties />);

    expect(screen.queryByTestId('properties')).not.toBeInTheDocument();
    expect(screen.getByTestId('backlinks')).toBeInTheDocument();
  });
});

/**
 * GEO-3819: every templated entity reads as its template and edits in the standard entity editor,
 * the one any other entity gets. Toggling edit mode swaps one for the other without a remount, and
 * the route keeps `AutomaticModeToggle` mounted on the template so `?edit=true` links still enter
 * edit mode. Person is left out: it needs a personal space to be a template at all, and is covered
 * by the profile tests above.
 */
describe.each(
  ENTITY_TEMPLATE_REGISTRY.filter(entry => entry.id !== 'person').map(entry => [entry.id, entry.typeIds[0]] as const)
)('EntityPageBody %s template edit mode', (templateId, typeId) => {
  const templateTestId = `live-${templateId}-template`;

  describe.each(['route', 'sidePanel'] as const)('in the %s', variant => {
    const renderBody = () =>
      variant === 'route'
        ? render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />)
        : render(<EntityPageBody variant="sidePanel" {...SHARED} />);

    beforeEach(() => {
      mocks.entity = { id: 'entity-1', types: [{ id: typeId }] };
    });

    it('renders the template when not editing', () => {
      renderBody();

      expect(screen.getByTestId(templateTestId)).toBeInTheDocument();
      expect(screen.queryByTestId('block-editor')).not.toBeInTheDocument();
    });

    it('renders the standard entity editor while editing', () => {
      mocks.editing = true;

      renderBody();

      expect(screen.queryByTestId(templateTestId)).not.toBeInTheDocument();
      expect(screen.queryByTestId('claim-page')).not.toBeInTheDocument();
      expect(screen.queryByTestId('topic-page')).not.toBeInTheDocument();
      expect(screen.getByTestId('block-editor')).toBeInTheDocument();
      expect(screen.getByTestId('properties')).toBeInTheDocument();
      expect(screen.getByTestId(variant === 'route' ? 'generic-entity-header' : 'title')).toBeInTheDocument();
    });

    it('returns to the template when edit mode is turned off', () => {
      mocks.editing = true;
      const { rerender } = renderBody();
      expect(screen.getByTestId('block-editor')).toBeInTheDocument();

      mocks.editing = false;
      rerender(
        variant === 'route' ? (
          <EntityPageBody variant="route" {...SHARED} serverRelations={[]} />
        ) : (
          <EntityPageBody variant="sidePanel" {...SHARED} />
        )
      );

      expect(screen.getByTestId(templateTestId)).toBeInTheDocument();
      expect(screen.queryByTestId('block-editor')).not.toBeInTheDocument();
    });
  });

  it('keeps the route edit entry point mounted on the template', () => {
    mocks.entity = { id: 'entity-1', types: [{ id: typeId }] };

    render(<EntityPageBody variant="route" {...SHARED} serverRelations={[]} />);

    expect(screen.getByTestId(templateTestId)).toBeInTheDocument();
    expect(screen.getByTestId('automatic-mode-toggle')).toBeInTheDocument();
  });
});
