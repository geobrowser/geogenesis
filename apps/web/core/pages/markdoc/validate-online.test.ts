import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { queryClient } from '~/core/query-client';

import { geoQuery } from '../geo/transport';
import { validateMarkdoc } from './validate';

vi.mock('../geo/transport', () => ({ EXPLAINER_STALE_MS: 60_000, geoQuery: vi.fn() }));

const geoQueryMock = vi.mocked(geoQuery);
const MISSING = '00000000000000000000000000000001';
const MUSK = '0223cfba58724616889e091c83ae1a39';
const AI = '41e851610e13a19441c4d980f2f2ce6b';

function opName(doc: unknown): string {
  const def = (doc as TypedDocumentNode<unknown, unknown>).definitions.find(d => d.kind === 'OperationDefinition');
  return def && def.kind === 'OperationDefinition' ? (def.name?.value ?? '') : '';
}

const musk = {
  id: MUSK,
  name: 'Elon Musk',
  description: null,
  spaceIds: [AI],
  types: [{ id: 'cccccccccccccccccccccccccccccccc', name: 'Person' }],
  valuesList: [],
  relationsList: [],
};

beforeEach(() => {
  queryClient.clear();
  geoQueryMock.mockReset();
  geoQueryMock.mockImplementation(async doc => {
    switch (opName(doc)) {
      case 'ExplainerEntities':
        return { entities: [] };
      case 'ExplainerSearch':
        return { search: [{ ...musk, spaceIds: [AI] }] };
      case 'ExplainerSpaces':
        return { spaces: [{ id: AI, type: 'DAO', topic: { name: 'AI' }, page: null }] };
      case 'ExplainerEntityCounts':
        return { entities: [] };
      case 'ExplainerSearchSpaces':
        return { spaces: [] };
      default:
        return { entity: null, property: null };
    }
  });
});

describe('validateMarkdoc online', () => {
  it('reports a missing entity at its line with "did you mean" and the alias it came from', async () => {
    const source = `---\ntitle: T\nlinks:\n  musk: graph://${MISSING}\n---\n\n[Elon Musk](@musk) builds rockets.\n\n{% references /%}\n`;
    const r = await validateMarkdoc(source, { online: true });
    const err = r.errors.find(e => e.message.includes('does not exist'));
    expect(err).toBeDefined();
    expect(err?.line).toBe(7);
    expect(err?.message).toMatch(/Did you mean: Elon Musk 0223cfba58724616889e091c83ae1a39/);
    expect(err?.message).toMatch(/via @musk, links table line 4/);
  });

  it('does not touch the network offline', async () => {
    const source = `---\ntitle: T\nlinks:\n  musk: graph://${MISSING}\n---\n\n[Elon Musk](@musk)\n`;
    const r = await validateMarkdoc(source, { online: false });
    expect(r.ok).toBe(true);
    expect(geoQueryMock).not.toHaveBeenCalled();
  });
});
