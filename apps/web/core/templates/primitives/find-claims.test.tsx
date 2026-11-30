import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClaimDraftView } from '../find-claims/types';
import type { FindClaimsApi, FindClaimsResult } from '../find-claims/use-find-claims';
import type { EntityLinkRowModel, EntityListSectionModel } from '../models';
import { EntityActionProvider } from './entity-overflow-menu';
import { RelatedListSection } from './related-list-section';
import { ShownClaims, ShownClaimsProvider, claimNameKey } from './shown-claims';

const SOURCE = 'c'.repeat(32);
const item: EntityLinkRowModel = {
  id: SOURCE,
  kind: 'source',
  kindLabel: 'Article',
  mediaType: 'article',
  title: 'An article',
  externalUrl: 'https://news.example/a',
  spaceId: 'b'.repeat(32),
};
const link = { id: 'e'.repeat(32), entityId: 'f'.repeat(32) };
const claim = (n: string) => ({
  id: n.repeat(32),
  name: `Claim ${n}`,
  values: [],
  relations: [],
  typeLink: link,
  pageLink: link,
  sourceLink: link,
});
const draft = (over: Partial<ClaimDraftView>): ClaimDraftView => ({
  id: 'd'.repeat(32),
  pageId: 'a'.repeat(32),
  sourceId: SOURCE,
  sourceName: 'An article',
  url: 'https://news.example/a',
  status: 'ready',
  startedAt: 0,
  outcomeSeen: true,
  claims: [claim('1'), claim('2')],
  ...over,
});
const press = vi.fn<() => Promise<FindClaimsResult>>();
const api: Omit<FindClaimsApi, 'drafts'> = {
  start: vi.fn(() => press()),
  retry: vi.fn(() => press()),
  dismiss: vi.fn(() => press()),
  publish: vi.fn(() => press()),
};

function show(drafts: ClaimDraftView[] = [], items = [item], shown: string[] = []) {
  const section: EntityListSectionModel = {
    id: 'sources',
    title: 'Sources',
    layout: 'cards',
    items,
    ingestionLink: {
      targetEntityId: 'a'.repeat(32),
      targetEntityName: 'Page',
      propertyId: '9'.repeat(32),
      propertyName: 'Sources',
      direction: 'target-to-source',
    },
  };
  return render(
    <EntityActionProvider callbacks={{ findClaims: { ...api, drafts } }}>
      <ShownClaimsProvider>
        <ShownClaims claims={shown.map(title => ({ title }))} />
        <RelatedListSection section={section} />
      </ShownClaimsProvider>
    </EntityActionProvider>
  );
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = async (element: HTMLElement) => act(async () => void fireEvent.click(element));

beforeEach(() => {
  vi.clearAllMocks();
  press.mockResolvedValue(null);
});
afterEach(cleanup);

describe('Find claims', () => {
  it('starts from the card, and shows why it could not', async () => {
    press.mockResolvedValue({ error: 'Limit reached.' });
    show();
    await click(button('Find claims in this source'));
    expect(api.start).toHaveBeenCalledWith({
      id: SOURCE,
      name: 'An article',
      url: 'https://news.example/a',
      spaceId: 'b'.repeat(32),
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Limit reached.');
  });

  it.each([
    ['no link', { externalUrl: undefined }],
    ['a video', { mediaType: 'video' as const }],
    ['a debate', { kind: 'debate' as const }],
  ])('is not offered on %s', (_, over) => {
    show([], [{ ...item, ...over }]);
    expect(screen.queryByText('Find claims in this source')).toBeNull();
  });

  it('working says it takes minutes and can be left', () => {
    show([draft({ status: 'working', claims: [] })]);
    expect(screen.getByText(/takes a few minutes. You can leave this page/)).toBeInTheDocument();
    expect(screen.queryByText('Find claims in this source')).toBeNull();
  });

  it('failed can be retried or dismissed', async () => {
    show([draft({ status: 'failed', error: "We couldn't read this source.", claims: [] })]);
    expect(screen.getByText("We couldn't read this source.")).toBeInTheDocument();
    await click(button('Retry'));
    expect(api.retry).toHaveBeenCalledTimes(1);
    await click(button('Dismiss'));
    expect(api.dismiss).toHaveBeenCalledTimes(1);
  });

  it('published and empty results say so', () => {
    show([draft({ status: 'published', claims: [], publishedCount: 1 })]);
    expect(screen.getByText('1 claim published from this source.')).toBeInTheDocument();
    cleanup();
    show([draft({ claims: [] })]);
    expect(screen.getByText(/No claims found/)).toBeInTheDocument();
  });

  it('publishes only what is left ticked', async () => {
    show([draft({})]);
    await click(button('2 claims found, review'));
    await click(screen.getByRole('checkbox', { name: 'Claim 1' }));
    await click(button('Publish 1 claim'));
    expect(api.publish).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'd'.repeat(32) }),
      [expect.objectContaining({ name: 'Claim 2' })],
      { spaceId: 'b'.repeat(32) }
    );
  });

  it('cannot publish nothing, and a failure keeps the list and its ticks', async () => {
    show([draft({})]);
    await click(button('2 claims found, review'));
    await click(button('Untick all'));
    expect(button('Publish 0 claims')).toBeDisabled();
    await click(screen.getByRole('checkbox', { name: 'Claim 2' }));
    press.mockResolvedValue({ error: 'Not published.' });
    await click(button('Publish 1 claim'));
    expect(screen.getByRole('alert')).toHaveTextContent('Not published.');
    expect(button('Publish 1 claim')).toBeEnabled();
  });

  it('a draft whose card is not shown is still reachable', async () => {
    show([draft({ sourceId: '7'.repeat(32), sourceName: 'Off the list' })]);
    expect(screen.getByText('Off the list')).toBeInTheDocument();
    await click(button('2 claims found, review'));
    expect(screen.getByTestId('find-claims-review')).toBeInTheDocument();
  });

  it('a claim the page shows starts unticked and labelled, and can be ticked', async () => {
    show([draft({})], [item], ['  claim 1. ']);
    await click(button('2 claims found, review'));
    const again = screen.getByRole('checkbox', { name: 'Claim 1 Already on this page' });
    expect(again).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('checkbox', { name: 'Claim 2' })).toHaveAttribute('aria-checked', 'true');
    expect(button('Publish 1 claim')).toBeEnabled();
    await click(again);
    expect(button('Publish 2 claims')).toBeEnabled();
  });

  it.each([
    ['Geo’s  “plan” works.', 'geo\'s "plan" works', true],
    ['Prices rose 5%', 'Prices rose 6%', false],
  ])('%s and %s: same name is %s', (a, b, same) => expect(claimNameKey(a) === claimNameKey(b)).toBe(same));
});
