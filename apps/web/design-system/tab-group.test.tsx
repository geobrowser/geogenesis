import '@testing-library/jest-dom/vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { InPageTabSwitch } from '~/core/state/in-page-tab-switch';
import { TabContentPending } from '~/core/state/pending-tab';

import { TabGroup } from './tab-group';

const mocks = vi.hoisted(() => ({ pending: new Set<string>(), pathname: '/space/space-1/overview' }));

vi.mock('next/navigation', () => ({ usePathname: () => mocks.pathname }));

/*
 * The real hook answers for the nearest Link above it.
 */
const LinkHrefContext = React.createContext<string | null>(null);

vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
  useLinkStatus: () => ({ pending: mocks.pending.has(React.use(LinkHrefContext) ?? '') }),
}));

vi.mock('~/design-system/prefetch-link', () => ({
  PrefetchLink: ({
    children,
    href,
    className,
    ref,
    onClick,
  }: {
    children: React.ReactNode;
    href: string;
    className: string;
    ref?: React.Ref<HTMLAnchorElement>;
    onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  }) => (
    <LinkHrefContext.Provider value={href}>
      <a
        href={href}
        className={className}
        ref={ref}
        onClick={onClick}
        data-selected={className.split(' ').includes('text-text')}
      >
        {children}
      </a>
    </LinkHrefContext.Provider>
  ),
}));

vi.mock('~/core/state/editable-store', () => ({ useEditable: () => ({ editable: false }) }));
vi.mock('~/core/state/editor/editor-provider', () => ({ useActiveTabIdForEditor: () => null }));
vi.mock('~/core/state/entity-side-panel-active-tab', () => ({ useEntitySidePanelActiveTab: () => null }));

const TABS = [
  { label: 'Overview', href: '/space/space-1/overview' },
  { label: 'Community', href: '/space/space-1/community' },
  { label: 'Activity', href: '/space/space-1/activity' },
];

beforeEach(() => {
  mocks.pending = new Set();
  mocks.pathname = '/space/space-1/overview';
});

/** The tabs reading as selected — the colour the row gives the committed or pending tab. */
function selectedLabels() {
  return [...document.querySelectorAll('a[data-selected="true"]')].map(a => (a.textContent ?? '').trim());
}

afterEach(cleanup);

/**
 * A tab reads as selected from `usePathname()`, which only updates when the navigation commits.
 */
/** Dispatches a click the way a browser would, so `defaultPrevented` is observable. */
function clickTab(label: string, init?: MouseEventInit) {
  const anchor = screen.getByRole('link', { name: label });
  const event = createEvent.click(anchor, init);
  fireEvent(anchor, event);
  return event;
}

describe('TabGroup live dot', () => {
  it('dots only the live tab', () => {
    render(<TabGroup tabs={[TABS[0]!, { ...TABS[1]!, live: true }, TABS[2]!]} />);
    expect(screen.getAllByTestId('tab-live-dot')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /Community/ })).toContainElement(screen.getByTestId('tab-live-dot'));
  });
});

describe('TabGroup pending state', () => {
  it('marks the tab being navigated to, before the route commits', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    render(<TabGroup tabs={TABS} />);

    expect(document.querySelectorAll('[data-tab-pending]')).toHaveLength(1);
  });

  it('draws no marker when nothing is pending', () => {
    render(<TabGroup tabs={TABS} />);

    expect(document.querySelectorAll('[data-tab-pending]')).toHaveLength(0);
  });

  it('hands the selected state to the pending tab, not the committed one', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    render(<TabGroup tabs={TABS} />);

    expect(selectedLabels()).toEqual(['Community']);
  });

  it('selects the committed tab while nothing is pending', () => {
    render(<TabGroup tabs={TABS} />);

    expect(selectedLabels()).toEqual(['Overview']);
  });

  // A navigation that fails or is interrupted reports `pending: false`, and the row has nothing to
  // unwind — it falls back to whatever the router committed.
  it('falls back to the committed tab when a pending navigation ends without one', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    const view = render(<TabGroup tabs={TABS} />);
    expect(selectedLabels()).toEqual(['Community']);

    mocks.pending = new Set();
    view.rerender(<TabGroup tabs={TABS} />);

    expect(selectedLabels()).toEqual(['Overview']);
  });

  /*
   * A second click while the first navigation is still out.
   *
   * The tabs report in tree order, so when the pending tab moves backwards along the row the tab
   * being *released* reports after the one being claimed.
   */
  it('keeps the newly pending tab when an earlier one releases after it', () => {
    mocks.pending = new Set(['/space/space-1/activity']);
    const view = render(<TabGroup tabs={TABS} />);
    expect(selectedLabels()).toEqual(['Activity']);

    mocks.pending = new Set(['/space/space-1/community']);
    view.rerender(<TabGroup tabs={TABS} />);

    expect(selectedLabels()).toEqual(['Community']);
  });

  // Purely visual: the marker cannot reach the Link to set `aria-busy`, so it must not be announced
  // as content either.
  it('hides the marker from assistive tech', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    render(<TabGroup tabs={TABS} />);

    expect(document.querySelector('[data-tab-pending]')).toHaveAttribute('aria-hidden');
  });
});

describe('TabGroup repeat-click guard', () => {
  it('swallows a second click on the tab already being fetched', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    render(<TabGroup tabs={TABS} />);

    expect(clickTab('Community').defaultPrevented).toBe(true);
  });

  it('lets a different tab through while one is pending', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    render(<TabGroup tabs={TABS} />);

    expect(clickTab('Activity').defaultPrevented).toBe(false);
  });

  // A modified or non-primary click is a new tab or window, not a repeat of the one in flight.
  it('lets a modified click through on the pending tab', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    render(<TabGroup tabs={TABS} />);

    expect(clickTab('Community', { metaKey: true }).defaultPrevented).toBe(false);
    expect(clickTab('Community', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(clickTab('Community', { shiftKey: true }).defaultPrevented).toBe(false);
    expect(clickTab('Community', { button: 1 }).defaultPrevented).toBe(false);
  });

  it('swallows a click on the tab already committed, while its content is still streaming', () => {
    mocks.pathname = '/space/space-1/community';
    render(<TabGroup tabs={TABS} />);

    expect(clickTab('Community').defaultPrevented).toBe(true);
  });

  it('leaves an ordinary click alone when nothing is pending', () => {
    render(<TabGroup tabs={TABS} />);

    expect(clickTab('Community').defaultPrevented).toBe(false);
  });
  // GEO-3820: Overview shows selected on a record route while editing, but clicking it still goes there.
  it('lets a tab selected only through a sub-route navigate', () => {
    mocks.pathname = '/space/space-1/claim/debates';
    render(<TabGroup tabs={[{ label: 'Overview', href: '/space/space-1/claim', activeOnRecordRoutes: true }]} />);

    expect(selectedLabels()).toEqual(['Overview']);
    expect(clickTab('Overview').defaultPrevented).toBe(false);
  });
});

describe('TabGroup with a content skeleton on the page', () => {
  let mounts = 0;

  function Content() {
    React.useEffect(() => {
      mounts++;
    }, []);
    return <p>content</p>;
  }

  function Page() {
    return (
      <>
        <TabGroup tabs={TABS} />
        <TabContentPending fallback={<p>loading</p>}>
          <Content />
        </TabContentPending>
      </>
    );
  }

  beforeEach(() => {
    mounts = 0;
  });

  it('shows the skeleton instead of the marker while a tab loads', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    render(<Page />);

    expect(document.querySelectorAll('[data-tab-pending]')).toHaveLength(0);
    expect(screen.getByText('loading')).toBeInTheDocument();
    expect(screen.getByText('content').parentElement).toHaveClass('hidden');
  });

  it('shows the content again once the tab has arrived, without remounting it', () => {
    mocks.pending = new Set(['/space/space-1/community']);
    const { rerender } = render(<Page />);

    mocks.pending = new Set();
    mocks.pathname = '/space/space-1/community';
    rerender(<Page />);

    expect(screen.queryByText('loading')).toBeNull();
    expect(screen.getByText('content').parentElement).not.toHaveClass('hidden');
    expect(mounts).toBe(1);
  });

  it('shows the skeleton for a tab switched in place, which has no link status', () => {
    window.history.replaceState(null, '', '/space/space-1/overview');
    render(
      <>
        <InPageTabSwitch />
        <TabGroup tabs={[{ label: 'Claims', href: '/space/space-1/overview?tabId=claims' }]} />
        <TabContentPending fallback={<p>loading</p>}>
          <Content />
        </TabContentPending>
      </>
    );

    clickTab('Claims');

    expect(screen.getByText('loading')).toBeInTheDocument();
  });
});

function focusTabAt(tab: HTMLElement, { left, right }: { left: number; right: number }, keyboard: boolean) {
  const row = tab.closest<HTMLElement>('.overflow-x-auto')!;
  vi.spyOn(row, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 300 } as DOMRect);
  vi.spyOn(tab, 'getBoundingClientRect').mockReturnValue({ left, right } as DOMRect);
  vi.spyOn(tab, 'matches').mockImplementation(selector => selector === ':focus-visible' && keyboard);
  tab.focus();
  return row;
}

describe('TabGroup keyboard focus', () => {
  it('scrolls a tab cut off at the end just far enough to show it and its ring', () => {
    render(<TabGroup tabs={TABS} />);

    const row = focusTabAt(screen.getByRole('link', { name: 'Activity' }), { left: 280, right: 340 }, true);

    expect(row.scrollLeft).toBe(44);
  });

  it('scrolls back for a tab cut off at the start', () => {
    render(<TabGroup tabs={TABS} />);
    const tab = screen.getByRole('link', { name: 'Overview' });
    tab.closest<HTMLElement>('.overflow-x-auto')!.scrollLeft = 100;

    const row = focusTabAt(tab, { left: -20, right: 40 }, true);

    expect(row.scrollLeft).toBe(76);
  });

  it('leaves a fully visible tab where it is', () => {
    render(<TabGroup tabs={TABS} />);

    const row = focusTabAt(screen.getByRole('link', { name: 'Community' }), { left: 100, right: 180 }, true);

    expect(row.scrollLeft).toBe(0);
  });

  it('does not scroll for a mouse focus', () => {
    render(<TabGroup tabs={TABS} />);

    const row = focusTabAt(screen.getByRole('link', { name: 'Activity' }), { left: 280, right: 340 }, false);

    expect(row.scrollLeft).toBe(0);
  });
});
