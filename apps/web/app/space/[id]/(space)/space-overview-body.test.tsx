import { cleanup, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { Provider, createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { defaultFeatureFlags, featureFlagsAtom } from '~/core/state/feature-flags';

const mocks = vi.hoisted(() => ({
  resolveSpaceSidebar: vi.fn(),
  SpaceTopicExploreContent: () => null,
  SpaceFeaturedTopicsContainer: () => null,
}));

vi.mock('./space-sidebar', () => ({ resolveSpaceSidebar: mocks.resolveSpaceSidebar }));
vi.mock('~/core/constants', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/constants')>()),
  ROOT_SPACE: 'root000000000000000000000000000',
}));
vi.mock('../cached-fetch-space', () => ({ cachedFetchSpace: vi.fn() }));
vi.mock('../../(entity)/[id]/[entityId]/cached-fetch-entity', () => ({ cachedFetchEntityPage: vi.fn() }));
vi.mock('~/core/telemetry/tracked-error-boundary', () => ({ TrackedErrorBoundary: () => null }));
vi.mock('./space-topic-explore-content', () => ({ SpaceTopicExploreContent: mocks.SpaceTopicExploreContent }));
vi.mock('~/partials/space-page/space-featured-topics-container', () => ({
  SpaceFeaturedTopicsContainer: mocks.SpaceFeaturedTopicsContainer,
}));
vi.mock('~/partials/editor/editor', () => ({ Editor: () => null }));
vi.mock('~/partials/entity-page/backlinks-server-container', () => ({ BacklinksServerContainer: () => null }));
vi.mock('~/partials/entity-page/toggle-entity-page', () => ({ ToggleEntityPage: () => null }));
vi.mock('~/partials/explore/root-explore-side-panel-container', () => ({
  RootExploreSidePanelContainer: () => <aside>root explore rail</aside>,
}));
vi.mock('~/partials/space-page/space-debate-activity-section', () => ({ SpaceDebateActivitySection: () => null }));
vi.mock('~/partials/space-page/space-overview-side-panel-container', () => ({
  SpaceOverviewSidePanelContainer: () => <aside>space rail</aside>,
}));

const { SpaceOverviewBody, SpaceTopicExploreBody } = await import('./space-overview-body');

const SPACE_ID = 'a19c345ab9866679b001d7d2138d88a1';
const ROOT_SPACE_ID = 'root000000000000000000000000000';

describe('SpaceOverviewBody', () => {
  it('renders without waiting for the community calls in its rail', async () => {
    mocks.resolveSpaceSidebar.mockReturnValue(new Promise(() => {}));
    const space = { id: SPACE_ID, entity: { id: SPACE_ID, name: 'Space', values: [], relations: [], types: [] } };

    const body = SpaceOverviewBody({ space: space as never, spaceId: SPACE_ID, tabId: undefined });
    const settled = await Promise.race([body.then(() => 'rendered'), new Promise(r => setTimeout(r, 50, 'waiting'))]);

    expect(settled).toBe('rendered');
  });
});

describe('SpaceTopicExploreBody', () => {
  const TOPIC_ID = '4ed3162278994f29bde7a6f7cf60e28e';

  it('puts Featured topics above the topic feed, streamed under its own Suspense (GEO-3909)', () => {
    const body = SpaceTopicExploreBody({ spaceId: SPACE_ID, spaceTopicId: TOPIC_ID });
    const [featured, content] = React.Children.toArray(body.props.children) as React.ReactElement<{
      children?: React.ReactElement<{ spaceId: string; spaceTopicId: string }>;
    }>[];

    expect(featured.type).toBe(React.Suspense);
    expect(featured.props.children?.type).toBe(mocks.SpaceFeaturedTopicsContainer);
    expect(featured.props.children?.props).toEqual({ spaceId: SPACE_ID, spaceTopicId: TOPIC_ID });
    expect(content.type).toBe(mocks.SpaceTopicExploreContent);
  });
});

/**
 * The rail beside a space's homepage, which `SpaceTopicExploreBody` and Overview share. A topic
 * space's Explore renders it synchronously, so it is the one rendered here.
 */
describe('space homepage rail (GEO-3908)', () => {
  afterEach(cleanup);

  function renderHomepage(spaceId: string, stored?: Partial<typeof defaultFeatureFlags>) {
    const store = createStore();
    if (stored) store.set(featureFlagsAtom, { ...defaultFeatureFlags, ...stored });

    return render(
      <Provider store={store}>
        <SpaceTopicExploreBody spaceId={spaceId} spaceTopicId="topic" />
      </Provider>
    );
  }

  it("hides a space's rail by default", () => {
    const { container } = renderHomepage(SPACE_ID);

    expect(container.querySelector('aside')).toBeNull();
  });

  it("brings a space's rail back with spaceHomepageSidePanel on", async () => {
    renderHomepage(SPACE_ID, { spaceHomepageSidePanel: true });

    await waitFor(() => expect(screen.queryByText('space rail')).not.toBeNull());
  });

  // Root's rail is Explore's panel, which this ticket leaves alone.
  it("keeps root's Explore rail with the flag off", () => {
    renderHomepage(ROOT_SPACE_ID);

    expect(screen.queryByText('root explore rail')).not.toBeNull();
  });
});
