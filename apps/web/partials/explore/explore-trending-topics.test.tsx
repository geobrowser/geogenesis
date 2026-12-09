import { act, cleanup, render, screen, within } from '@testing-library/react';

import * as React from 'react';

import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ExploreTrendingTopics } from './explore-trending-topics';

vi.mock('~/design-system/fallback-image', () => ({
  FallbackImage: ({ value }: { value: string }) => <img alt="" src={value} />,
}));

const SPACE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const topics = ['AI', 'Dating', 'US Politics', 'Human rights', 'Law', 'Climate', 'Health', 'Space'].map((name, i) => ({
  id: `t${i}`,
  name,
  spaceId: SPACE,
  imageUrl: i === 0 ? 'ipfs://ai' : null,
}));

let observed: { callback: IntersectionObserverCallback; targets: Element[] }[] = [];

beforeEach(() => {
  observed = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      targets: Element[] = [];
      constructor(callback: IntersectionObserverCallback) {
        observed.push({ callback, targets: this.targets });
      }
      observe(target: Element) {
        this.targets.push(target);
      }
      disconnect() {}
      unobserve() {}
      takeRecords() {
        return [];
      }
    }
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ExploreTrendingTopics', () => {
  it('names the section and draws two rows, each chip once for assistive tech and Tab', () => {
    render(<ExploreTrendingTopics topics={topics} />);
    const section = screen.getByRole('region', { name: 'Trending topics' });
    // Only the visible group's links are exposed; the loop's copy is aria-hidden.
    const links = within(section).getAllByRole('link');
    expect(links).toHaveLength(topics.length);
    for (const topic of topics) within(section).getByRole('link', { name: topic.name });
    expect(links[0]!.getAttribute('href')).toBe(`/space/${SPACE}/t0`);
    expect(links[0]!.getAttribute('data-geo-analytics-label')).toBe('Trending topic chip AI');

    const copies = section.querySelectorAll('[aria-hidden="true"][data-trend-group="copy"]');
    expect(copies).toHaveLength(2);
    for (const copy of copies) {
      for (const link of copy.querySelectorAll('a')) expect(link.getAttribute('tabindex')).toBe('-1');
    }
    // Two lanes of four.
    expect(section.querySelectorAll('[data-trend-group="first"]')[0]!.querySelectorAll('a')).toHaveLength(4);
  });

  it('shows the topic image, else its initial', () => {
    render(<ExploreTrendingTopics topics={topics} />);
    const section = within(screen.getByRole('region', { name: 'Trending topics' }));
    expect(section.getByRole('link', { name: 'AI' }).querySelector('img')?.getAttribute('src')).toBe('ipfs://ai');
    const dating = section.getByRole('link', { name: 'Dating' });
    expect(dating.querySelector('img')).toBeNull();
    expect(dating.querySelector('[aria-hidden="true"]')?.textContent).toBe('D');
  });

  it('moves only while on screen', () => {
    render(<ExploreTrendingTopics topics={topics} />);
    const section = screen.getByRole('region', { name: 'Trending topics' });
    expect(section.hasAttribute('data-running')).toBe(false);
    const { callback } = observed[0]!;
    act(() =>
      callback([{ target: section, isIntersecting: true } as unknown as IntersectionObserverEntry], {} as never)
    );
    expect(section.hasAttribute('data-running')).toBe(true);
    act(() =>
      callback([{ target: section, isIntersecting: false } as unknown as IntersectionObserverEntry], {} as never)
    );
    expect(section.hasAttribute('data-running')).toBe(false);
  });

  // Parity with the prototype's `.trending-section h2`: 21px, weight 580, 26px tall.
  it("sets the heading in the prototype's size and weight", () => {
    const css = fs.readFileSync(path.join(__dirname, 'explore-trending-topics.module.css'), 'utf8');
    const heading = css.match(/\.heading \{([^}]*)\}/)?.[1] ?? '';
    expect(heading).toMatch(/font-size: 21px;/);
    expect(heading).toMatch(/font-weight: 580;/);
    expect(heading).toMatch(/line-height: 1\.25;/);
  });
});
