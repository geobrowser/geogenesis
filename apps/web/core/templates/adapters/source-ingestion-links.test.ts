import { describe, expect, it } from 'vitest';

import {
  ingestionLinkEnds,
  parseIngestionLink,
  sourcesIngestionLink,
  topicCoverageIngestionLink,
} from './source-ingestion-links';

const [PAGE, SOURCE, SPACE] = ['a', 'c', 'f'].map(c => c.repeat(32)) as [string, string, string];
const pageLink = sourcesIngestionLink(PAGE, 'Story', SPACE);
const topicLink = topicCoverageIngestionLink(PAGE, 'Topic', SPACE);

describe('section link builders', () => {
  it("carry the page's space, so a side-panel + picks from it rather than the route's", () => {
    expect(pageLink.targetSpaceId).toBe(SPACE);
    expect(topicLink.targetSpaceId).toBe(SPACE);
    expect(sourcesIngestionLink(PAGE, 'Story', undefined)).not.toHaveProperty('targetSpaceId');
  });
});

describe('ingestionLinkEnds', () => {
  const source = { id: SOURCE, name: 'Report' };
  it('a page points at its sources; a Topic is pointed at by them', () => {
    expect(ingestionLinkEnds(pageLink, source)).toMatchObject({ from: { id: PAGE }, to: source });
    expect(ingestionLinkEnds(topicLink, source)).toMatchObject({ from: source, to: { id: PAGE } });
  });
});

describe('parseIngestionLink', () => {
  it.each([
    ['a page', pageLink],
    ['a Topic', topicLink],
    ['a page with no space', sourcesIngestionLink(PAGE, null, undefined)],
  ])("reads back %s's link as it was written", (_name, link) =>
    expect(parseIngestionLink(JSON.parse(JSON.stringify(link)))).toEqual(link)
  );

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a string', 'link'],
    ['no page', { ...pageLink, targetEntityId: undefined }],
    ['a page id that is not one', { ...pageLink, targetEntityId: 'nope' }],
    ['a name that is not text', { ...pageLink, targetEntityName: 5 }],
    ['a space id that is not one', { ...pageLink, targetSpaceId: 'nope' }],
    ['a property no section reads', { ...pageLink, propertyId: SOURCE }],
    ['the other direction', { ...pageLink, direction: 'source-to-target' }],
  ])('refuses %s', (_name, value) => expect(parseIngestionLink(value)).toBeNull());
});
