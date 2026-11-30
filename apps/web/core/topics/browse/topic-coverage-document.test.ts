import { type DocumentNode, type FieldNode, Kind, type OperationDefinitionNode, print } from 'graphql';
import { describe, expect, it } from 'vitest';

import { exploreEntitiesConnectionDocument } from '~/core/explore/explore-entities-document';
import { TEMPLATE_ONTOLOGY } from '~/core/templates/ontology';

import { decodeCoverage, relationScopedTopicCoverageDocument, topicCoverageDocument } from './use-topic-coverage';

function operation(doc: DocumentNode): OperationDefinitionNode {
  const op = doc.definitions.find(d => d.kind === Kind.OPERATION_DEFINITION);
  if (!op) throw new Error('no operation in document');
  return op as OperationDefinitionNode;
}

function fields(selections: readonly unknown[] | undefined): FieldNode[] {
  return ((selections ?? []) as { kind: string }[]).filter(s => s.kind === Kind.FIELD) as FieldNode[];
}

function child(node: { selectionSet?: { selections: readonly unknown[] } }, name: string): FieldNode {
  const found = fields(node.selectionSet?.selections).find(f => f.name.value === name);
  if (!found) throw new Error(`no \`${name}\` selection`);
  return found;
}

function names(node: { selectionSet?: { selections: readonly unknown[] } }): string[] {
  return fields(node.selectionSet?.selections)
    .map(f => f.alias?.value ?? f.name.value)
    .sort();
}

/** The card's per-entity selection, wherever it hangs in a given document. */
function coverageEntityFields(): string[] {
  const root = fields(operation(topicCoverageDocument).selectionSet.selections)[0];
  return names(child(child(root, 'nodes'), 'fromEntity'));
}

describe('the topic coverage document', () => {
  it('selects the same per-entity fields the explore feed decodes', () => {
    // Coverage renders `ExploreFeedCard` from these rows. A field the feed selects and this one
    // doesn't is not a type error — it decodes to a missing thumbnail, an empty type line or a
    // timestamp that reads as the epoch, on a card that otherwise looks right.
    const feedNodeFields = names(
      child(fields(operation(exploreEntitiesConnectionDocument).selectionSet.selections)[0], 'nodes')
    );
    expect(coverageEntityFields()).toEqual(feedNodeFields);
  });

  it('scopes the relation, both its ends, and nothing else', () => {
    // `print` reformats every object argument across several lines, so the clauses are compared
    // against the whitespace-collapsed document rather than the source text.
    const printed = print(topicCoverageDocument).replace(/\s+/g, ' ');
    // Without `typeId` the filter matches any relation aimed at the topic — a parent's `Subtopics`
    // link included — and returns a count that looks plausible and is wrong.
    expect(printed).toContain('typeId: {is: $topicsPropertyId}');
    expect(printed).toContain('toEntityId: {is: $topicId}');
    // `overlaps`, not `containedBy`: the latter requires the entity's types to be a subset of the
    // list, so an episode that picks up a second type would silently vanish. The two agree on
    // today's data, which is what makes the mistake easy to make and hard to see.
    expect(printed).toContain('typeIds: {overlaps: $typeIds}');
    expect(printed).not.toContain('containedBy');
    // Spaces are scoped with `overlaps` for a sharper reason: `spaceIds` is an array column, so
    // `in` would demand an entity's whole set of spaces equal ours and drop every multi-space one.
    expect(printed).toContain('spaceIds: {overlaps: $spaceIds}');
  });

  it('does not scope its value and relation lists to a space list it cannot have', () => {
    // A topic gathers across every space in the graph, so there is no list to narrow to before the
    // rows say which spaces they came from. The variable must be absent, not empty.
    expect(print(topicCoverageDocument)).not.toContain('spaceIdsForLists');
    expect((operation(topicCoverageDocument).variableDefinitions ?? []).map(v => v.variable.name.value)).not.toContain(
      'spaceIdsForLists'
    );
  });

  it('pages with a cursor, and asks for no total it does not render', () => {
    // `totalCount` is a second scan of the filtered set on every page. Nothing shows it — the
    // composition strip is what says how much a topic holds.
    const root = fields(operation(topicCoverageDocument).selectionSet.selections)[0];
    expect(names(root)).toEqual(['nodes', 'pageInfo']);
  });

  it("leaves the relation's own space open unless asked, then filters it to the same spaces", () => {
    // Master's Topic page reads the unscoped document; the template opts into the scoped one so a
    // source tagged with the topic only in another space is not listed as this space's.
    const relationFilter = (doc: DocumentNode) => {
      const root = fields(operation(doc).selectionSet.selections)[0]!;
      const filter = root.arguments?.find(arg => arg.name.value === 'filter');
      return print(filter!.value).replace(/\s+/g, ' ');
    };
    expect(relationFilter(topicCoverageDocument)).not.toContain('spaceId:');
    expect(relationFilter(relationScopedTopicCoverageDocument)).toContain('spaceId: {in: $spaceIds}');
    expect(relationFilter(relationScopedTopicCoverageDocument)).toContain('spaceIds: {overlaps: $spaceIds}');
  });

  it('reads publish dates in the scoped document only', () => {
    expect(print(topicCoverageDocument)).not.toContain('publishDates');
    const printed = print(relationScopedTopicCoverageDocument);
    expect(printed).toContain('publishDates: valuesList');
    expect(printed).toContain(TEMPLATE_ONTOLOGY.PUBLISH_DATE_PROPERTY_ID);
    expect(printed).toContain(TEMPLATE_ONTOLOGY.AIR_DATE_PROPERTY_ID);
  });
});

describe("a coverage row's publish date", () => {
  const HERE = '41e851610e13a19441c4d980f2f2ce6b';
  const ELSEWHERE = 'c9f267dcb0d270718c2a3c45a64afd32';
  const { PUBLISH_DATE_PROPERTY_ID: PUBLISHED, AIR_DATE_PROPERTY_ID: AIRED } = TEMPLATE_ONTOLOGY;
  const dateOf = (...publishDates: object[]) =>
    decodeCoverage({
      relationsConnection: {
        nodes: [
          {
            fromEntity: {
              id: 'e66844fbb15f4a5ab788f591d055d486',
              name: 'Source',
              description: null,
              spaceIds: [HERE],
              createdAt: '1796048456',
              backlinks: { totalCount: 0 },
              types: [],
              valuesList: [],
              relationsList: [],
              publishDates,
            },
          },
        ],
      },
    }).rows.map(row => row.publishedAt);

  it.each([
    ['none stored, never the creation time', [], null],
    [
      'the stored instant',
      [{ propertyId: PUBLISHED, spaceId: HERE, datetime: '2003-08-24T00:00:00Z' }],
      '2003-08-24T00:00:00Z',
    ],
    ['a stored day', [{ propertyId: PUBLISHED, spaceId: HERE, date: '2003-08-24' }], '2003-08-24'],
    ['an air date', [{ propertyId: AIRED, spaceId: HERE, datetime: '2020-01-01T00:00:00Z' }], '2020-01-01T00:00:00Z'],
    [
      'the publish date over an air date',
      [
        { propertyId: AIRED, spaceId: HERE, date: '2020-01-01' },
        { propertyId: PUBLISHED, spaceId: ELSEWHERE, date: '2021-01-01' },
      ],
      '2021-01-01',
    ],
    [
      "the shown space's own date first",
      [
        { propertyId: PUBLISHED, spaceId: ELSEWHERE, date: '2020-01-01' },
        { propertyId: PUBLISHED, spaceId: HERE, date: '2021-01-01' },
      ],
      '2021-01-01',
    ],
    [
      "another space's when its own is blank",
      [
        { propertyId: PUBLISHED, spaceId: HERE, text: ' ' },
        { propertyId: PUBLISHED, spaceId: ELSEWHERE, date: '2020-01-01' },
      ],
      '2020-01-01',
    ],
  ])('%s', (_name, values, expected) => {
    expect(dateOf(...values)).toEqual([expected]);
  });
});

describe("a coverage row's link", () => {
  const HERE = '41e851610e13a19441c4d980f2f2ce6b';
  const ELSEWHERE = 'c9f267dcb0d270718c2a3c45a64afd32';
  const linkOf = (...webUrls: object[]) =>
    decodeCoverage({
      relationsConnection: {
        nodes: [
          {
            fromEntity: {
              id: 'e66844fbb15f4a5ab788f591d055d486',
              name: 'Source',
              description: null,
              spaceIds: [HERE],
              createdAt: '1796048456',
              backlinks: { totalCount: 0 },
              types: [],
              valuesList: [],
              relationsList: [],
              webUrls,
            },
          },
        ],
      },
    }).rows.map(row => row.webUrl);

  it.each([
    ['none stored', [], null],
    ['a blank one', [{ spaceId: HERE, text: ' ' }], null],
    ["another space's", [{ spaceId: ELSEWHERE, text: 'https://b.example' }], 'https://b.example'],
    [
      "the shown space's own first",
      [
        { spaceId: ELSEWHERE, text: 'https://b.example' },
        { spaceId: HERE, text: 'https://a.example' },
      ],
      'https://a.example',
    ],
  ])('reads %s', (_, webUrls, expected) => expect(linkOf(...webUrls)).toEqual([expected]));
});
