import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SourceDraft } from '../adapters/template-add-edits';
import type { EntityActionCallbacks, EntityListSectionModel, SourceAddStage, TemplateAddResult } from '../models';
import { TEMPLATE_ACTIONS } from '../template-actions';
import { TopicTemplate } from '../views/topic-template';
import { EntityActionProvider } from './entity-overflow-menu';
import { RelatedListSection } from './related-list-section';

const SPACE = 'b'.repeat(32);
const NEW_ID = 'c'.repeat(32);
const section: EntityListSectionModel = {
  id: 'sources',
  title: 'Sources',
  layout: 'cards',
  items: [],
  emptyText: 'No sources',
  ingestionLink: {
    targetEntityId: 'a'.repeat(32),
    targetEntityName: 'Gaza',
    propertyId: 'd'.repeat(32),
    propertyName: 'Sources',
    direction: 'target-to-source',
  },
};
const listed = {
  id: 'f'.repeat(32),
  kind: 'source' as const,
  kindLabel: 'Article',
  title: 'Old',
  externalUrl: 'https://example.com/old',
};

type Press = {
  draft: SourceDraft;
  stage: (stage: SourceAddStage) => void;
  settle: (result: TemplateAddResult) => Promise<void>;
};

function setup(model = section, topic = false) {
  const presses: Press[] = [];
  const holdAddDraft = vi.fn<NonNullable<EntityActionCallbacks['holdAddDraft']>>();
  const callbacks: EntityActionCallbacks = {
    holdAddDraft,
    onAddSource: (draft, onStage) =>
      new Promise(resolve =>
        presses.push({
          draft,
          stage: stage => act(() => onStage?.(stage)),
          settle: async result => act(async () => resolve(result)),
        })
      ),
  };
  const ui = (next: EntityListSectionModel) =>
    topic ? (
      <TopicTemplate
        model={{ id: next.ingestionLink!.targetEntityId, title: 'Topic', sections: [next] }}
        actionCallbacks={callbacks}
      />
    ) : (
      <EntityActionProvider callbacks={callbacks}>
        <RelatedListSection section={next} />
      </EntityActionProvider>
    );
  const { rerender } = render(ui(model));
  return { presses, holdAddDraft, update: (next: EntityListSectionModel) => rerender(ui(next)) };
}

const field = () => screen.queryByPlaceholderText(/Paste a link/);
function submitLink(value = 'example.com/story?utm_source=x') {
  if (!field()) fireEvent.click(screen.getByRole('button', { name: 'Add source' }));
  fireEvent.change(field()!, { target: { value } });
  act(() => {
    fireEvent.submit(field()!.closest('form')!);
  });
}
const row = () => screen.queryByTestId('source-add-row');

afterEach(() => {
  cleanup();
  TEMPLATE_ACTIONS.addSource = true;
});

describe('Sources "+"', () => {
  it('imports from Context + into Sources and shares duplicate detection between entry points', async () => {
    const topicSection = {
      ...section,
      ingestionLink: { ...section.ingestionLink!, direction: 'source-to-target' as const },
    };
    const { presses } = setup(topicSection, true);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Context' })).getByRole('button', { name: 'Add context' })
    );
    expect(screen.getByRole('button', { name: 'Import source' })).toBeDisabled();
    submitLink();
    expect(presses[0]!.draft.link).toEqual(topicSection.ingestionLink);
    presses[0]!.stage('fetching');
    expect(
      within(screen.getByRole('region', { name: 'Sources' })).getByText('Getting link details…')
    ).toBeInTheDocument();
    submitLink();
    expect(screen.getByRole('alert')).toHaveTextContent('already a source');
    expect(presses).toHaveLength(1);
    await presses[0]!.settle({ ok: true, id: NEW_ID, spaceId: SPACE, name: 'Imported article' });
    expect(within(screen.getByRole('region', { name: 'Sources' })).getByText('Imported article')).toBeInTheDocument();
  });

  it('restores a withdrawn Context import only to the Context popover', async () => {
    const { presses, holdAddDraft } = setup(section, true);
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Context' })).getByRole('button', { name: 'Add context' })
    );
    submitLink();
    await presses[0]!.settle({ ok: false, error: 'x', reason: 'withdrawn' });
    act(() => holdAddDraft.mock.calls[0]![0]());
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Import source' })).toBeInTheDocument();
    expect(field()).toHaveValue('https://example.com/story');
  });

  it('closes at submit, then shows fetching and publishing, then the source, without a reload', async () => {
    const { presses, holdAddDraft, update } = setup({ ...section, items: [listed] });
    submitLink();
    expect(field()).toBeNull();
    const [press] = presses;
    expect(press!.draft).toMatchObject({
      url: 'https://example.com/story',
      link: section.ingestionLink,
      listedIds: [listed.id],
    });
    expect(holdAddDraft).toHaveBeenCalledWith(expect.any(Function), 'add_source');

    press!.stage('fetching');
    expect(row()).toHaveTextContent('Getting link details…');
    press!.stage('publishing');
    expect(row()).toHaveTextContent('Publishing…');

    await press!.settle({ ok: true, id: NEW_ID, spaceId: SPACE, name: 'The story' });
    expect(row()).toBeNull();
    expect(screen.getByText('The story').closest('a')).toHaveAttribute('href', expect.stringContaining(NEW_ID));

    // The section's own row takes over, once.
    update({ ...section, items: [{ ...listed, id: NEW_ID, title: 'The story' }, listed] });
    expect(screen.getAllByText('The story')).toHaveLength(1);
    update({ ...section, items: [listed] });
    expect(screen.queryByText('The story')).toBeNull();
  });

  it('a failure can be retried as the same source', async () => {
    const { presses } = setup();
    submitLink();
    await presses[0]!.settle({ ok: false, error: 'x' });
    expect(row()).toHaveTextContent("This source couldn't be added.");
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(presses[1]!.draft.entityId).toBe(presses[0]!.draft.entityId);
    await presses[1]!.settle({ ok: true, id: NEW_ID, spaceId: SPACE, name: 'The story' });
    expect(row()).toBeNull();
  });

  it('pasting a failed link again is a retry of it too, and a failure can be dismissed', async () => {
    const { presses } = setup();
    submitLink();
    await presses[0]!.settle({ ok: false, error: 'x' });
    submitLink();
    expect(presses[1]!.draft.entityId).toBe(presses[0]!.draft.entityId);
    expect(screen.getAllByTestId('source-add-row')).toHaveLength(1);
    await presses[1]!.settle({ ok: false, error: 'x' });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(row()).toBeNull();
    expect(screen.getByText('No sources')).toBeInTheDocument();
  });

  it('a duplicate the graph finds says so, with nothing to retry', async () => {
    const { presses } = setup();
    submitLink();
    await presses[0]!.settle({ ok: false, error: 'That link is already a source on this page.', reason: 'duplicate' });
    expect(row()).toHaveTextContent('already a source on this page');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it.each(['www.example.com/old/', 'http://example.com/old#x'])('a listed link (%s) is refused in the form', value => {
    const { presses } = setup({ ...section, items: [listed] });
    submitLink(value);
    expect(screen.getByRole('alert')).toHaveTextContent('already a source on this page');
    expect(presses).toHaveLength(0);
  });

  it('a link still publishing is refused a second time', () => {
    const { presses } = setup();
    submitLink();
    submitLink();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(presses).toHaveLength(1);
  });

  it.each(['hello', 'ftp://example.com/a'])('%s is not a link', value => {
    const { presses } = setup();
    submitLink(value);
    expect(screen.getByRole('alert')).toHaveTextContent('Paste a link to a web page.');
    expect(presses).toHaveLength(0);
  });

  it('a withdrawn link (a dismissed sign-in) leaves no row and goes back in the form', async () => {
    const { presses, holdAddDraft } = setup();
    submitLink();
    await presses[0]!.settle({ ok: false, error: 'x', reason: 'withdrawn' });
    act(() => holdAddDraft.mock.calls[0]![0]());
    expect(row()).toBeNull();
    expect(field()).toHaveValue('https://example.com/story');
  });

  it("does not carry one page's rows to the next", () => {
    const { update } = setup();
    submitLink();
    update({ ...section, ingestionLink: { ...section.ingestionLink!, targetEntityId: '9'.repeat(32) } });
    expect(row()).toBeNull();
  });

  it('opens in a bottom sheet on a phone, without raising the keyboard', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(max-width: 767px)' || query === '(hover: none), (pointer: coarse)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      setup();
      fireEvent.click(screen.getByRole('button', { name: 'Add source' }));
      expect(screen.getByRole('dialog', { name: 'Add source' })).toHaveAttribute('data-testid', 'bottom-sheet');
      expect(field()).not.toHaveFocus();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('is not drawn with the flag off, off Sources, or on a live section with no page to link to', () => {
    TEMPLATE_ACTIONS.addSource = false;
    setup();
    cleanup();
    TEMPLATE_ACTIONS.addSource = true;
    setup({ ...section, title: 'Cases' });
    setup({ ...section, ingestionLink: undefined });
    expect(screen.queryByRole('button', { name: 'Add source' })).toBeNull();
  });
});
