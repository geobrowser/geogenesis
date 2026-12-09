import '@testing-library/jest-dom/vitest';
import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';

import type React from 'react';

import { Provider, useAtomValue } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CLAIM_TYPE_ID } from '~/core/claims/ontology';
import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import type { ExploreFeedItem } from '~/core/explore/fetch-explore-feed';
import { NavUtils } from '~/core/utils/utils';

import { ExploreCardTitle, exploreCardHeading } from './explore-card-title';
import { entitySidePanelAtom } from '~/atoms';

// Forwards everything to a real anchor: the heading's behaviour is its `href`, its `onClick` and
// its opener data attribute, and a mock that kept only `href` would render a link that does nothing.
vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({
    children,
    entityId: _entityId,
    spaceId: _spaceId,
    ...rest
  }: {
    children: React.ReactNode;
    entityId?: string;
    spaceId?: string;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...rest}>{children}</a>,
}));

const CLAIM_NAME = 'Fast fashion should be discouraged with higher taxation';

const article: ExploreFeedItem = {
  entityId: 'entity-1',
  spaceId: 'space-1',
  spaceName: 'Fashion',
  spaceImage: null,
  types: [],
  createdAtSec: 0,
  title: 'A regular entity',
  description: null,
  imageUrl: null,
  recordingUrls: [],
  debateVideoUrls: [],
  debateClaim: null,
  commentCount: 0,
  isMemberOrEditor: true,
  hasPendingMembershipRequest: false,
};

const debate: ExploreFeedItem = {
  ...article,
  entityId: 'debate-1',
  types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }],
  // What `debate-publish-draft` actually names a Debate entity: the debaters, then the motion.
  title: `Ada vs. Blaise on ${CLAIM_NAME}`,
  debateClaim: { entityId: 'claim-1', name: CLAIM_NAME },
};

function PanelProbe() {
  const target = useAtomValue(entitySidePanelAtom);
  return <div data-testid="panel">{target ? `${target.entityId} in ${target.spaceId}` : 'closed'}</div>;
}

function renderTitle(item: ExploreFeedItem, opensSidePanel = false) {
  return render(
    <Provider>
      <ExploreCardTitle item={item} opensSidePanel={opensSidePanel} />
      <PanelProbe />
    </Provider>
  );
}

/** Dispatches a click the way a browser would, so `defaultPrevented` is observable. */
function clickTitle(init?: MouseEventInit) {
  const anchor = screen.getByRole('link');
  const event = createEvent.click(anchor, init);
  fireEvent(anchor, event);
  return event;
}

afterEach(cleanup);
afterEach(() => vi.restoreAllMocks());

describe('exploreCardHeading', () => {
  it('heads an ordinary card with its own name, opening itself', () => {
    expect(exploreCardHeading(article)).toEqual({ text: 'A regular entity', target: article });
  });

  it('heads a debate with the claim it argued, opening the claim', () => {
    expect(exploreCardHeading(debate)).toEqual({
      text: CLAIM_NAME,
      target: { entityId: 'claim-1', spaceId: 'space-1', types: [{ id: CLAIM_TYPE_ID, name: 'Claim' }] },
    });
  });

  it('falls back to the debate entity name when the Claims relation is missing', () => {
    const unrelated = { ...debate, debateClaim: null };
    expect(exploreCardHeading(unrelated)).toEqual({ text: unrelated.title, target: unrelated });
  });
});

describe('ExploreCardTitle', () => {
  it('renders the claim as the heading of a debate card', () => {
    renderTitle(debate);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(CLAIM_NAME);
    expect(screen.queryByText(debate.title)).toBeNull();
  });

  it('points a debate heading at the claim entity, not at the debate', () => {
    renderTitle(debate);

    expect(screen.getByRole('link')).toHaveAttribute('href', NavUtils.toEntity('space-1', 'claim-1'));
  });

  it('opens the claim in the side panel on a surface that has opted in', () => {
    renderTitle(debate, true);

    const event = clickTitle();

    expect(screen.getByTestId('panel')).toHaveTextContent('claim-1 in space-1');
    expect(event.defaultPrevented).toBe(true);
  });

  // The attribute is what exempts the link from the panel's outside-pointerdown close, so an open
  // panel switches targets instead of tearing down and rebuilding. `ExploreCardEntityLink` withholds
  // it from debates (GEO-2794); typing the target as a Claim is what keeps that rule off this link.
  it('marks a debate heading as a side-panel opener, because it opens a claim', () => {
    renderTitle(debate, true);

    expect(screen.getByRole('link')).toHaveAttribute('data-entity-side-panel-opener');
  });

  it('leaves a modified click to the browser so the claim can open in a new tab', () => {
    renderTitle(debate, true);

    const event = clickTitle({ metaKey: true });

    expect(screen.getByTestId('panel')).toHaveTextContent('closed');
    expect(event.defaultPrevented).toBe(false);
  });

  // The data block explore view renders the same card and has not opted in.
  it('navigates to the claim on a surface that has not opted in', () => {
    renderTitle(debate);

    const event = clickTitle();

    expect(screen.getByTestId('panel')).toHaveTextContent('closed');
    expect(event.defaultPrevented).toBe(false);
  });

  // Falling back to the debate's own name means falling back to the debate as the target, and a
  // debate is the full-screen video experience GEO-2794 keeps out of the panel.
  it('still navigates when the heading is the debate entity name', () => {
    renderTitle({ ...debate, debateClaim: null }, true);

    const event = clickTitle();

    expect(screen.getByTestId('panel')).toHaveTextContent('closed');
    expect(event.defaultPrevented).toBe(false);
  });

  it('leaves every other card headed by its own name', () => {
    renderTitle(article, true);

    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('A regular entity');
    expect(screen.getByRole('link')).toHaveAttribute('href', NavUtils.toEntity('space-1', 'entity-1'));
  });

  // Preston's round 8: holding room for the longest moment claim left a blank band under the picture.
  // The heading keeps its own claim's height instead, and the words it shows are clamped to its lines.
  it('shows other words in the room of its own heading, clamped to the lines its own heading takes', () => {
    const getComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = getComputedStyle(element, pseudo);
      if (!(element as HTMLElement).hasAttribute?.('data-held-heading-own')) return style;
      return new Proxy(style, { get: (target, key) => (key === 'lineHeight' ? '23px' : Reflect.get(target, key)) });
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: this.hasAttribute('data-held-heading-own') ? 46 : 0 } as DOMRect;
    });
    const longer = 'A much longer claim that a moment of this debate can switch the heading to';
    render(
      <Provider>
        <ExploreCardTitle item={debate} opensSidePanel={false} text={longer} />
      </Provider>
    );

    const heading = screen.getByRole('heading', { level: 2 });
    // Its own claim is laid out for its height only: unseen, unread.
    const own = heading.querySelector('[data-held-heading-own]') as HTMLElement;
    expect(own).toHaveTextContent(exploreCardHeading(debate).text);
    expect(own).toHaveClass('invisible');
    expect(own).toHaveAttribute('aria-hidden', 'true');
    // The words shown sit over it, at its bottom, cut to its two lines with an ellipsis.
    const shown = heading.querySelector('[data-held-heading-shown]') as HTMLElement;
    expect(shown).toHaveTextContent(longer);
    expect(shown).toHaveClass('absolute', 'bottom-0', 'max-h-full', 'overflow-hidden');
    expect(shown.style.webkitLineClamp).toBe('2');
    expect(heading).toHaveAccessibleName(longer);
  });

  // A linked heading underlines on hover, and an underline does not propagate into an absolutely
  // positioned box: the shown words must take it over from the heading, through the cell between.
  it('carries a linked heading hover underline onto the words it shows', () => {
    render(
      <Provider>
        <ExploreCardTitle item={debate} opensSidePanel={false} text="A moment's own claim" />
      </Provider>
    );
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading).toHaveClass('hover:underline');
    expect(heading.querySelector('[data-held-heading]')).toHaveClass('[text-decoration-line:inherit]');
    expect(heading.querySelector('[data-held-heading-shown]')).toHaveClass('[text-decoration-line:inherit]');
  });

  // The clamp is the own claim's line count, so when that changes (a narrower column, the web font
  // arriving) the shown words must follow it.
  it('re-clamps the words it shows when its own heading changes height', () => {
    let height = 46;
    const getComputedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudo) => {
      const style = getComputedStyle(element, pseudo);
      if (!(element as HTMLElement).hasAttribute?.('data-held-heading-own')) return style;
      return new Proxy(style, { get: (target, key) => (key === 'lineHeight' ? '23px' : Reflect.get(target, key)) });
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return { height: this.hasAttribute('data-held-heading-own') ? height : 0 } as DOMRect;
    });
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );
    try {
      render(
        <Provider>
          <ExploreCardTitle item={debate} opensSidePanel={false} text="A moment's own claim" />
        </Provider>
      );
      const shown = screen.getByRole('heading', { level: 2 }).querySelector('[data-held-heading-shown]') as HTMLElement;
      expect(shown.style.webkitLineClamp).toBe('2');
      height = 69;
      act(() => observers.forEach(observe => observe()));
      expect(shown.style.webkitLineClamp).toBe('3');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('draws its own heading plainly, holding nothing, when it shows its own words', () => {
    render(
      <Provider>
        <ExploreCardTitle item={debate} opensSidePanel={false} />
      </Provider>
    );
    const heading = screen.getByRole('heading', { level: 2 });
    expect(heading.querySelector('[data-held-heading]')).toBeNull();
    expect(heading).toHaveTextContent(exploreCardHeading(debate).text);
  });
});
