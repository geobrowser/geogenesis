import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { Provider, createStore } from 'jotai';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EXPLORE_WELCOME_DISMISSED_ATTRIBUTE, EXPLORE_WELCOME_DISMISSED_SCRIPT } from '~/core/explore/explore-welcome';

import { ExploreWelcomeCard } from './explore-welcome-card';
import { setFirstMediaPaintedForTests } from './first-media-painted';
import { dismissedNoticesAtom } from '~/atoms';

// The literal, not the exported const: it is already in real users' localStorage from the old
// welcome banner, and the card must honor it. A rename has to be a conscious edit here too.
const PERSISTED_NOTICE_ID = 'exploreWelcomeCurator';

function renderCard(store = createStore()) {
  render(
    <Provider store={store}>
      <main>
        <ExploreWelcomeCard />
      </main>
    </Provider>
  );
  return store;
}

const heading = () => screen.queryByRole('heading', { name: 'Welcome to geo!' });
const closeButton = () => screen.getByRole('button', { name: 'Dismiss welcome card' });

beforeEach(() => {
  localStorage.clear();
  setFirstMediaPaintedForTests(false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute(EXPLORE_WELCOME_DISMISSED_ATTRIBUTE);
});

describe('ExploreWelcomeCard', () => {
  it('shows the approved copy word for word', () => {
    renderCard();

    expect(heading()).toBeInTheDocument();
    expect(screen.getByText('Welcome to geo!').nextElementSibling).toHaveTextContent(
      'Watch a debate. Agree or disagree? Cast your vote.'
    );
  });

  // Round 8: the phone subtitle read smaller than the prototype's and sat on one line.
  it('sets the subtitle at the prototype’s Geist 14px / 21px on every width', () => {
    renderCard();

    const subtitle = screen.getByText('Welcome to geo!').nextElementSibling;
    expect(subtitle).toHaveClass('text-[14px]', 'leading-[21px]');
    expect(subtitle).not.toHaveClass('@max-[420px]:text-[16px]');
  });

  // A reader who closed the card is hidden by CSS until the dismissed list is read; an eager <img>
  // still downloads under `display: none`, a lazy one does not.
  it('loads its images lazily, so a hidden card fetches nothing', () => {
    renderCard();
    // The ring art waits for the lead card's stills.
    expect(document.querySelectorAll('[data-explore-announcement] img')).toHaveLength(0);
    act(() => setFirstMediaPaintedForTests(true));

    const images = document.querySelectorAll('[data-explore-announcement] img');
    expect(images).toHaveLength(2);
    images.forEach(image => expect(image).toHaveAttribute('loading', 'lazy'));
  });

  it('shows the plain Geo mark above the title, with no globe behind it', () => {
    renderCard();

    const card = document.querySelector('[data-explore-announcement]')!;
    expect(card.querySelector('img[src*="globe"]')).toBeNull();
    const title = screen.getByRole('heading', { name: 'Welcome to geo!' });
    expect(title.previousElementSibling?.querySelector('svg')).not.toBeNull();
  });

  it('dismisses under the id the old banner already stored', async () => {
    const store = renderCard();

    await userEvent.click(closeButton());

    expect(heading()).not.toBeInTheDocument();
    expect(store.get(dismissedNoticesAtom)).toEqual([PERSISTED_NOTICE_ID]);
  });

  it('stays hidden for a reader who closed the old banner', () => {
    const store = createStore();
    store.set(dismissedNoticesAtom, [PERSISTED_NOTICE_ID]);
    renderCard(store);

    expect(heading()).not.toBeInTheDocument();
  });

  it('hands focus to the feed instead of dropping it', async () => {
    renderCard();
    closeButton().focus();

    await userEvent.keyboard('{Enter}');

    expect(document.activeElement).toBe(document.querySelector('main'));
  });

  describe('leaving', () => {
    let finish: () => void;

    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(240);
      HTMLElement.prototype.animate = vi.fn(() => {
        const finished = new Promise<void>(resolve => (finish = resolve));
        return { finished } as unknown as Animation;
      });
    });

    afterEach(() => {
      // jsdom has no `animate`; put it back the way it was.
      delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
    });

    it('records the dismissal at once and stays until it has animated out', async () => {
      const store = renderCard();

      await userEvent.click(closeButton());

      expect(store.get(dismissedNoticesAtom)).toEqual([PERSISTED_NOTICE_ID]);
      expect(heading()).toBeInTheDocument();
      expect(HTMLElement.prototype.animate).toHaveBeenCalledTimes(2);

      await act(async () => finish());

      expect(heading()).not.toBeInTheDocument();
    });

    it('does not move under reduced motion', async () => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }));
      renderCard();

      await userEvent.click(closeButton());

      expect(HTMLElement.prototype.animate).not.toHaveBeenCalled();
      expect(heading()).not.toBeInTheDocument();
    });
  });
});

/** The root layout's inline script, which hides the card from first paint once dismissed. */
describe('EXPLORE_WELCOME_DISMISSED_SCRIPT', () => {
  const run = () => new Function(EXPLORE_WELCOME_DISMISSED_SCRIPT)();
  const marked = () => document.documentElement.hasAttribute(EXPLORE_WELCOME_DISMISSED_ATTRIBUTE);

  it('marks <html> when the stored notices include the welcome', () => {
    localStorage.setItem('dismissedNotices', JSON.stringify(['someOtherNotice', PERSISTED_NOTICE_ID]));
    run();
    expect(marked()).toBe(true);
  });

  it('reads the same storage the dismissal writes to', async () => {
    renderCard();
    await userEvent.click(closeButton());

    run();

    expect(marked()).toBe(true);
  });

  it('leaves it unmarked for a new reader, another notice, or a corrupt value', () => {
    run();
    localStorage.setItem('dismissedNotices', JSON.stringify(['someOtherNotice']));
    run();
    localStorage.setItem('dismissedNotices', '{not json');
    run();
    expect(marked()).toBe(false);
  });

  it('is what the stylesheet hides the card under', () => {
    const selector = `[data-explore-announcement='${PERSISTED_NOTICE_ID}']`;
    const css = readFileSync(join(__dirname, '../../styles/styles.css'), 'utf8');
    expect(css).toContain(`html[${EXPLORE_WELCOME_DISMISSED_ATTRIBUTE}] ${selector}`);

    renderCard();
    expect(document.querySelector(selector)).toContainElement(heading());
  });
});
