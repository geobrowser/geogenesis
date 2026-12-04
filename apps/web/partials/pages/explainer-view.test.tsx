import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { MARKDOC_SOURCE_PROPERTY_ID } from '~/core/pages/ontology';

import { ExplainerView } from './explainer-view';

const mocks = vi.hoisted(() => ({
  editing: false,
  flag: false,
  source: '# Page' as string | null,
  typings: [] as { id: string; spaceId: string; isLocal: boolean; hasBeenPublished: boolean; isDeleted?: boolean }[],
  clear: vi.fn(),
  name: null as string | null,
  writeName: vi.fn(() => true),
  setName: vi.fn(),
  sheet: vi.fn(),
}));

function storedValues() {
  const row = (propertyId: string, value: string) => ({
    entity: { id: 'e' },
    spaceId: 's',
    property: { id: propertyId },
    value,
  });
  return [
    ...(mocks.source === null ? [] : [row(MARKDOC_SOURCE_PROPERTY_ID, mocks.source)]),
    ...(mocks.name === null ? [] : [row(SystemIds.NAME_PROPERTY, mocks.name)]),
  ];
}

vi.mock('~/core/hooks/use-user-is-editing', () => ({ useUserIsEditing: () => mocks.editing }));
vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => mocks.flag }));
vi.mock('~/core/sync/use-store', () => ({
  useValues: ({ selector }: { selector: (v: ReturnType<typeof storedValues>[number]) => boolean }) =>
    storedValues().filter(selector),
  useRelations: () => mocks.typings,
  getValues: () => [],
  getRelations: () => [],
}));
vi.mock('~/core/sync/use-sync-engine', () => ({
  useSyncEngine: () => ({ store: { clearLocalChangesByIds: mocks.clear } }),
}));
vi.mock('~/core/sync/use-mutate', () => ({
  useMutate: () => ({ storage: { entities: { name: { set: mocks.setName } } } }),
}));
vi.mock('~/core/pages/explainer-store', () => ({ writeSource: () => undefined, writeName: mocks.writeName }));
vi.mock('~/partials/entity-page/editable-entity-page', () => ({
  EditableEntityPage: (props: unknown) => {
    mocks.sheet(props);
    return <div data-testid="property-sheet" />;
  },
}));
vi.mock('~/partials/entity-page/editable-entity-header', () => ({
  EditableHeading: ({ onChange }: { onChange: (v: string) => void }) => (
    <button type="button" onClick={() => onChange('Renamed')}>
      heading
    </button>
  ),
}));
vi.mock('~/partials/entity-page/entity-page-inline-description', () => ({ EntityPageInlineDescription: () => null }));
vi.mock('~/partials/entity-page/entity-page-metadata-header', () => ({ EntityPageMetadataHeader: () => null }));
vi.mock('~/core/hooks/use-space', () => ({ useSpace: () => ({ space: null }) }));
vi.mock('~/core/hooks/use-toast', () => ({ useSetToast: () => () => undefined }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('./explainer-preview', () => ({ ExplainerPreview: () => <div data-testid="rendered-page" /> }));
vi.mock('./use-source-writer', () => ({
  MAX_MARKDOC_SOURCE_BYTES: 65536,
  useSourceWriter: () => ({ draft: '', change: () => undefined, flush: () => undefined, tooLarge: false }),
}));
vi.mock('~/core/pages/markdoc/validate', () => ({ validateMarkdoc: () => new Promise(() => undefined) }));

// the view loads the prompt code (compile, Markdoc) on mount without awaiting it; load it before any
// test so no import is still running when the environment is torn down
beforeAll(() => import('~/core/pages/prompt/build-prompt'), 60_000);

afterEach(() => {
  cleanup();
  Object.assign(mocks, { editing: false, flag: false, source: '# Page', typings: [], name: null });
  for (const fn of [mocks.clear, mocks.writeName, mocks.setName, mocks.sheet]) fn.mockClear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

const renderView = () => render(<ExplainerView entityId="e" spaceId="s" variant="route" />);

describe('ExplainerView', () => {
  it.each([false, true])('shows the rendered page without the explainerPages flag (editing: %s)', editing => {
    mocks.editing = editing;
    renderView();
    expect(screen.getByTestId('rendered-page')).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens the editor in edit mode with the flag on', () => {
    Object.assign(mocks, { editing: true, flag: true });
    renderView();
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('does not offer editing on an empty page without the flag', () => {
    Object.assign(mocks, { editing: true, source: null });
    renderView();
    expect(screen.getByText(/has no page in this space yet/).textContent).not.toMatch(/edit mode/);
  });
});

describe('Remove Explainer type', () => {
  const local = { id: 'types-rel', spaceId: 'space-1', isLocal: true, hasBeenPublished: false };

  it('clears a local, unpublished Types relation without the flag, so the entity and its edits come back', () => {
    Object.assign(mocks, { editing: true, source: null, typings: [local] });
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Explainer type' }));
    expect(mocks.clear).toHaveBeenCalledWith({ spaceId: 'space-1', valueIds: [], relationIds: ['types-rel'] });
  });

  it('is not offered for a published Explainer, in browse mode, or with the flag on', () => {
    Object.assign(mocks, { editing: true, typings: [local, { ...local, id: 'synced', isLocal: false }] });
    renderView();
    expect(screen.queryByRole('button', { name: 'Remove Explainer type' })).toBeNull();
    cleanup();
    Object.assign(mocks, { editing: false, typings: [local] });
    renderView();
    expect(screen.queryByRole('button', { name: 'Remove Explainer type' })).toBeNull();
    cleanup();
    Object.assign(mocks, { editing: true, flag: true, typings: [local] });
    renderView();
    expect(screen.queryByRole('button', { name: 'Remove Explainer type' })).toBeNull();
  });
});

describe('Page | Properties', () => {
  const editing = () => Object.assign(mocks, { editing: true, flag: true });
  const tab = (name: string) => screen.getByRole('tab', { name });

  it('opens on Page, switches to Properties and remembers the choice for the session', () => {
    editing();
    renderView();
    expect(tab('Page').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('textbox', { name: 'Markdoc source' })).toBeTruthy();

    fireEvent.click(tab('Properties'));
    expect(screen.getByTestId('property-sheet')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Markdoc source' })).toBeNull();
    expect(new URLSearchParams(window.location.search).get('explainer')).toBe('properties');

    cleanup();
    window.history.replaceState(null, '', '/');
    renderView();
    expect(tab('Properties').getAttribute('aria-selected')).toBe('true');
  });

  it('deep links with ?explainer=properties', () => {
    editing();
    window.history.replaceState(null, '', '/?explainer=properties');
    renderView();
    expect(screen.getByTestId('property-sheet')).toBeTruthy();
  });

  it('leaves the page source out of the sheet and points to the page editor instead', () => {
    editing();
    window.history.replaceState(null, '', '/?explainer=properties');
    renderView();
    expect(mocks.sheet).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'e', spaceId: 's', hiddenPropertyIds: [MARKDOC_SOURCE_PROPERTY_ID] })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit page' }));
    expect(screen.getByRole('textbox', { name: 'Markdoc source' })).toBeTruthy();
  });

  it('writes a name edited in Properties through to the front matter title', () => {
    editing();
    window.history.replaceState(null, '', '/?explainer=properties');
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'heading' }));
    expect(mocks.writeName).toHaveBeenCalledWith(expect.anything(), 'e', 's', 'Renamed');
  });

  it('shows the side panel Properties only, with a link to the page editor', () => {
    editing();
    render(<ExplainerView entityId="e" spaceId="s" variant="sidePanel" />);
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByTestId('property-sheet')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit page' }).getAttribute('href')).toBe('/space/s/e');
  });
});

describe('page title vs name', () => {
  it('says nothing while they agree', () => {
    Object.assign(mocks, { editing: true, flag: true, source: '---\ntitle: Water\n---\n', name: 'Water ' });
    renderView();
    expect(screen.queryByTestId('title-name-note')).toBeNull();
  });

  it('shows a difference and lets the author pick either side', () => {
    Object.assign(mocks, { editing: true, flag: true, source: '---\ntitle: Water\n---\n', name: 'Water use' });
    renderView();
    expect(screen.getByTestId('title-name-note').textContent).toContain('“Water” but the name is “Water use”');
    fireEvent.click(screen.getByRole('button', { name: 'Use title as name' }));
    expect(mocks.setName).toHaveBeenCalledWith('e', 's', 'Water');
    fireEvent.click(screen.getByRole('button', { name: 'Use name as title' }));
    expect(mocks.writeName).toHaveBeenCalledWith(expect.anything(), 'e', 's', 'Water use');
  });
});
