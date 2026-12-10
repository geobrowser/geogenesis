import { type DocumentNode, parse, visit } from 'graphql';
import { describe, expect, it } from 'vitest';

import * as documents from '../geo/documents';
import { TAGS } from '../markdoc/compile';
import { componentNames } from '../runtime/schema';
import { starterMarkdocSource } from '../starter';
import { REQUEST_PLACEHOLDER, buildAuthoringPrompt, isStarterSource } from './build-prompt';
import { COPY_QUERIES, GEO_GRAPHQL_ENDPOINT } from './geo-queries';
import { issuesText } from './issues-text';
import { NON_TAG_COMPONENTS, referencedComponents, tagReference } from './reference';

const SPACE = '41e851610e13a19441c4d980f2f2ce6b';
const ENTITY = '11111111111111111111111111111111';
const ctx = (source: string) => ({ spaceId: SPACE, spaceName: 'AI', entityId: ENTITY, source });

describe('tag reference', () => {
  it('covers every schema component, and nothing the schema lacks', () => {
    const mentioned = referencedComponents();
    const notAuthorable = Object.entries(NON_TAG_COMPONENTS)
      .filter(([, how]) => how == null)
      .map(([name]) => name);
    expect([...mentioned, ...notAuthorable].sort()).toEqual([...componentNames].sort());
  });

  it('lists every block tag', () => {
    const reference = tagReference();
    for (const tag of Object.keys(TAGS)) expect(reference).toContain(`- \`${tag}\``);
  });
});

describe('buildAuthoringPrompt', () => {
  const starter = starterMarkdocSource({ title: 'Untitled explainer', spaceId: SPACE });

  it('carries the context, the request spot, both data paths and the tag reference', () => {
    const prompt = buildAuthoringPrompt(ctx(starter));
    expect(prompt).toContain(SPACE);
    expect(prompt).toContain('AI (');
    expect(prompt).toContain(ENTITY);
    expect(prompt).toContain(REQUEST_PLACEHOLDER);
    expect(prompt).toContain('npx skills add geobrowser/geo-skills --skill geo-query');
    expect(prompt).toContain(GEO_GRAPHQL_ENDPOINT);
    for (const q of COPY_QUERIES) expect(prompt).toContain(q.query);
    expect(prompt).toContain('- `chart`');
    expect(prompt).toContain('Never invent');
    expect(prompt).toContain('graph://new/');
    expect(prompt).toContain('## Writing the page');
    expect(prompt).toContain('## Before you hand it back');
    expect(prompt).toContain('600-1,200 words');
  });

  it('asks for a new page from the starter, and a revision otherwise', () => {
    expect(buildAuthoringPrompt(ctx(starter))).toContain('Write a new page.');
    expect(buildAuthoringPrompt(ctx(starter))).not.toContain('Current page:');
    const written = '---\ntitle: Water\n---\n\nSome text.\n';
    const prompt = buildAuthoringPrompt(ctx(written));
    expect(prompt).toContain('Revise the page below');
    expect(prompt).toContain('Some text.');
  });

  it('never mentions fixture data', () => {
    expect(buildAuthoringPrompt(ctx(starter))).not.toMatch(/fixture/i);
  });

  it('stays under about 4k words', () => {
    expect(buildAuthoringPrompt(ctx(starter)).split(/\s+/).length).toBeLessThan(4000);
  });
});

describe('isStarterSource', () => {
  it('is true for the starter and for an empty source only', () => {
    expect(isStarterSource(starterMarkdocSource({ title: 'Water', spaceId: SPACE }), SPACE)).toBe(true);
    expect(isStarterSource('  ', SPACE)).toBe(true);
    expect(isStarterSource('---\ntitle: Water\n---\n\nMine.\n', SPACE)).toBe(false);
  });
});

describe('issuesText', () => {
  it('formats errors then warnings, one per line', () => {
    const text = issuesText([{ line: 3, tag: 'stat', message: 'bad' }], [{ message: 'unused' }]);
    expect(text.split('\n')).toEqual(['ERROR   line 3 {% stat %}: bad', 'warning page: unused']);
  });
});

/** Field paths (with argument names) a document selects, fragments inlined. */
function fieldPaths(source: string | DocumentNode): Set<string> {
  const doc = typeof source === 'string' ? parse(source) : source;
  const fragments = new Map(
    doc.definitions
      .filter(d => d.kind === 'FragmentDefinition')
      .map(d => [(d as { name: { value: string } }).name.value, d])
  );
  const out = new Set<string>();
  const walk = (node: { selectionSet?: { selections: readonly unknown[] } }, prefix: string) => {
    for (const sel of (node.selectionSet?.selections ?? []) as {
      kind: string;
      name: { value: string };
      arguments?: { name: { value: string } }[];
      selectionSet?: { selections: readonly unknown[] };
    }[]) {
      if (sel.kind === 'FragmentSpread') walk(fragments.get(sel.name.value) as never, prefix);
      else if (sel.kind === 'InlineFragment') walk(sel, prefix);
      else {
        const path = prefix ? `${prefix}.${sel.name.value}` : sel.name.value;
        out.add(path);
        for (const a of sel.arguments ?? []) out.add(`${path}(${a.name.value})`);
        walk(sel, path);
      }
    }
  };
  visit(doc, {
    OperationDefinition(op) {
      walk(op, '');
    },
  });
  return out;
}

describe('copy-ready queries', () => {
  it('use only fields and arguments the validator documents use', () => {
    const known = new Set<string>();
    for (const d of Object.values(documents)) for (const p of fieldPaths(d as unknown as DocumentNode)) known.add(p);
    expect(
      [...fieldPaths('query X($id: UUID!) { entity(id: $id) { bogusField } }')].filter(p => !known.has(p))
    ).toEqual(['entity.bogusField']);
    for (const q of COPY_QUERIES) {
      const unknown = [...fieldPaths(q.query)].filter(p => !known.has(p));
      expect(unknown, q.title).toEqual([]);
    }
  });
});
