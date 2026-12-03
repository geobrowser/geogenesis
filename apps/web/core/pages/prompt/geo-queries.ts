/**
 * Copy-ready reads for agents without the geo-query skill. They use only fields and arguments the
 * validator's own documents use (`geo/documents.tsx`); a test holds them to that.
 */

export const GEO_GRAPHQL_ENDPOINT = 'https://api-testnet.geobrowser.io/graphql';

export type CopyQuery = { title: string; query: string; variables: Record<string, unknown> };

export const COPY_QUERIES: CopyQuery[] = [
  {
    title: 'Search by name across spaces (add "spaceId" to search one space)',
    query: `query Search($q: String!) {
  search(query: $q, first: 10) { id name description spaceIds types { id name } }
}`,
    variables: { q: 'OpenAI' },
  },
  {
    title: 'An entity: its spaces, values and relations (every property and target with its id)',
    query: `query Entity($id: UUID!) {
  entity(id: $id) {
    id name description spaceIds types { id name }
    valuesList(first: 100) { spaceId propertyId property { name dataTypeName } text integer float decimal boolean date datetime }
    relationsList(first: 100) { spaceId typeId type { name } toEntity { id name } }
  }
}`,
    variables: { id: 'b950159237a34aea8d522fcab3735a91' },
  },
  {
    title: 'A claim and the claims that support or oppose it (incoming "Supports" / "Opposes")',
    query: `query Claim($id: UUID!) {
  entity(id: $id) {
    id name spaceIds types { id name }
    relationsList(first: 100) { typeId type { name } toEntity { id name } }
    backlinksList(first: 100) { type { name } fromEntity { id name } }
  }
}`,
    variables: { id: 'CLAIM_ID' },
  },
  {
    title: "A property's value in each space that has it (for a fact link)",
    query: `query Fact($id: UUID!, $property: UUID!) {
  entity(id: $id) {
    name spaceIds
    valuesList(first: 50, filter: { propertyId: { is: $property } }) { spaceId propertyId unit property { name } text integer float decimal date datetime }
  }
}`,
    variables: { id: 'ENTITY_ID', property: 'PROPERTY_ID' },
  },
  {
    title: 'A space: its name, and the entities in it (add typeIds: { in: [TYPE_ID] } to narrow)',
    query: `query Space($space: UUID!) {
  spaces(filter: { id: { in: [$space] } }) { id type topic { name } }
  entities(spaceId: $space, first: 50) { id name types { id name } }
}`,
    variables: { space: '41e851610e13a19441c4d980f2f2ce6b' },
  },
];

/** The queries as a prompt section: one curl-able block each. */
export function copyQueriesText(): string {
  return COPY_QUERIES.map(
    q => `${q.title}:\n\`\`\`graphql\n${q.query}\n\`\`\`\nvariables: \`${JSON.stringify(q.variables)}\``
  ).join('\n\n');
}
