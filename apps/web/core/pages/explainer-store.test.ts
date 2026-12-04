import { describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ source: null as string | null }));
vi.mock('~/core/sync/use-store', () => ({
  getRelations: () => [],
  getValues: () => (store.source === null ? [] : [{ value: store.source }]),
}));

const { writeName, writeSource } = await import('./explainer-store');
const { MARKDOC_SOURCE_PROPERTY_ID } = await import('./ontology');

function fakeStorage() {
  return {
    values: { set: vi.fn() },
    entities: { name: { set: vi.fn() } },
  };
}

const E = '11111111111111111111111111111111';
const S = '22222222222222222222222222222222';

describe('writeSource', () => {
  it('stores the source and syncs the frontmatter title to the name', () => {
    store.source = null;
    const storage = fakeStorage();
    writeSource(storage as never, E, S, '---\ntitle: "  Water use  "\n---\n\nBody.\n');
    expect(storage.values.set).toHaveBeenCalledWith(
      expect.objectContaining({ property: expect.objectContaining({ id: MARKDOC_SOURCE_PROPERTY_ID }) })
    );
    expect(storage.entities.name.set).toHaveBeenCalledWith(E, S, 'Water use');
  });

  it('keeps the name when the source has no title', () => {
    store.source = null;
    const storage = fakeStorage();
    writeSource(storage as never, E, S, 'Just text.\n');
    expect(storage.values.set).toHaveBeenCalledTimes(1);
    expect(storage.entities.name.set).not.toHaveBeenCalled();
  });

  it('writes the name only when the title changed, so a name set elsewhere survives body edits', () => {
    store.source = '---\ntitle: Water\n---\n\nOld body.\n';
    const storage = fakeStorage();
    writeSource(storage as never, E, S, '---\ntitle: Water\n---\n\nNew body.\n');
    expect(storage.entities.name.set).not.toHaveBeenCalled();
    writeSource(storage as never, E, S, '---\ntitle: Water use\n---\n\nNew body.\n');
    expect(storage.entities.name.set).toHaveBeenCalledWith(E, S, 'Water use');
  });
});

describe('writeName', () => {
  it('sets the name and rewrites the front matter title', () => {
    store.source = '---\ntitle: Old\n---\n\nBody.\n';
    const storage = fakeStorage();
    expect(writeName(storage as never, E, S, 'New')).toBe(true);
    expect(storage.entities.name.set).toHaveBeenCalledWith(E, S, 'New');
    expect(storage.values.set).toHaveBeenCalledWith(
      expect.objectContaining({ value: '---\ntitle: "New"\n---\n\nBody.\n' })
    );
  });

  it('sets only the name when the title is multi-line', () => {
    store.source = '---\ntitle: >\n  Old\n---\n';
    const storage = fakeStorage();
    expect(writeName(storage as never, E, S, 'New')).toBe(false);
    expect(storage.entities.name.set).toHaveBeenCalledWith(E, S, 'New');
    expect(storage.values.set).not.toHaveBeenCalled();
  });
});
