import { describe, expect, it, vi } from 'vitest';

vi.mock('~/core/sync/use-store', () => ({ getRelations: () => [] }));

const { writeSource } = await import('./explainer-store');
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
    const storage = fakeStorage();
    writeSource(storage as never, E, S, '---\ntitle: "  Water use  "\n---\n\nBody.\n');
    expect(storage.values.set).toHaveBeenCalledWith(
      expect.objectContaining({ property: expect.objectContaining({ id: MARKDOC_SOURCE_PROPERTY_ID }) })
    );
    expect(storage.entities.name.set).toHaveBeenCalledWith(E, S, 'Water use');
  });

  it('keeps the name when the source has no title', () => {
    const storage = fakeStorage();
    writeSource(storage as never, E, S, 'Just text.\n');
    expect(storage.values.set).toHaveBeenCalledTimes(1);
    expect(storage.entities.name.set).not.toHaveBeenCalled();
  });
});
