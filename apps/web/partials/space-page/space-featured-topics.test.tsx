import { cleanup, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { SpaceFeaturedTopics } from './space-featured-topics';

afterEach(cleanup);

const SPACE_ID = '89bd89bf28ff8a0963faf92a8c905e20';
const topics = [
  { id: '158b1fd3d0ec4de5a73813bdc24c0fb5', name: 'Israel-Lebanon war' },
  { id: '4ed3162278994f29bde7a6f7cf60e28e', name: 'Israel-Gaza war' },
];

describe('SpaceFeaturedTopics', () => {
  it('renders nothing when the space features no topics', () => {
    const { container } = render(<SpaceFeaturedTopics spaceId={SPACE_ID} topics={[]} />);

    expect(container.innerHTML).toBe('');
  });

  it('titles the section "Featured topics" and links each topic in this space, in order', () => {
    render(<SpaceFeaturedTopics spaceId={SPACE_ID} topics={topics} />);

    const section = screen.getByRole('region', { name: 'Featured topics' });
    expect(within(section).getByRole('heading', { name: 'Featured topics' }).tagName).toBe('H2');

    const links = within(screen.getByRole('navigation', { name: 'Featured topics' })).getAllByRole('link');
    expect(links.map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Israel-Lebanon war', `/space/${SPACE_ID}/158b1fd3d0ec4de5a73813bdc24c0fb5`],
      ['Israel-Gaza war', `/space/${SPACE_ID}/4ed3162278994f29bde7a6f7cf60e28e`],
    ]);
  });

  it('labels chip clicks for analytics apart from the subtopic chips', () => {
    render(<SpaceFeaturedTopics spaceId={SPACE_ID} topics={topics} />);

    const link = screen.getByRole('link', { name: 'Israel-Lebanon war' });
    expect(link.getAttribute('data-geo-analytics-label')).toBe('Featured topic');
    expect(link.getAttribute('data-geo-analytics-intent')).toBe('open_featured_topic');
  });
});
