import { graphql } from '~/core/gql';

/**
 * GraphQL documents for Explainer pages (the Markdoc page kit and its validator).
 *
 * A `.tsx` file because `codegen.ts` only scans `.tsx` for documents. Selections come from the
 * geo-pages-lab client; `client.ts` keeps its row shaping on top of the results.
 *
 * Every entity selection takes `$valueFilter` / `$relationFilter` (empty = all spaces) and
 * `$imageFilter` (the Image URL property, for avatar/cover targets).
 */

export const explainerEntityFieldsFragment = graphql(`
  fragment ExplainerEntityFields on Entity {
    id
    name
    description
    spaceIds
    types {
      id
      name
    }
    valuesList(first: 200, filter: $valueFilter) {
      spaceId
      propertyId
      property {
        name
        dataTypeName
      }
      text
      integer
      float
      decimal
      boolean
      date
      datetime
      time
      point
    }
    relationsList(first: 300, filter: $relationFilter) {
      spaceId
      typeId
      type {
        name
      }
      toEntity {
        id
        name
        valuesList(first: 5, filter: $imageFilter) {
          text
        }
      }
    }
  }
`);

export const explainerPropertyQuery = graphql(`
  query ExplainerProperty($id: UUID!) {
    property(id: $id) {
      id
      name
      dataTypeName
    }
  }
`);

export const explainerEntitiesQuery = graphql(`
  query ExplainerEntities(
    $spaceId: UUID
    $spaceIds: UUIDFilter
    $typeIds: UUIDFilter
    $first: Int
    $offset: Int
    $filter: EntityFilter
    $orderBy: [EntitiesOrderBy!]
    $valueFilter: ValueFilter
    $relationFilter: RelationFilter
    $imageFilter: ValueFilter
  ) {
    entities(
      spaceId: $spaceId
      spaceIds: $spaceIds
      typeIds: $typeIds
      first: $first
      offset: $offset
      filter: $filter
      orderBy: $orderBy
    ) {
      ...ExplainerEntityFields
    }
  }
`);

export const explainerEntitiesOrderedQuery = graphql(`
  query ExplainerEntitiesOrdered(
    $propertyId: UUID!
    $spaceIds: [UUID!]
    $typeIds: [UUID!]
    $dir: SortOrder
    $dataType: String
    $first: Int
    $offset: Int
    $filter: EntityFilter
    $valueFilter: ValueFilter
    $relationFilter: RelationFilter
    $imageFilter: ValueFilter
  ) {
    entitiesOrderedByProperty(
      propertyId: $propertyId
      spaceIds: $spaceIds
      typeIds: $typeIds
      sortDirection: $dir
      dataType: $dataType
      first: $first
      offset: $offset
      filter: $filter
    ) {
      ...ExplainerEntityFields
    }
  }
`);

export const explainerEntityQuery = graphql(`
  query ExplainerEntity(
    $id: UUID!
    $valueFilter: ValueFilter
    $relationFilter: RelationFilter
    $imageFilter: ValueFilter
  ) {
    entity(id: $id) {
      ...ExplainerEntityFields
    }
  }
`);

export const explainerTypeSchemaQuery = graphql(`
  query ExplainerTypeSchema($id: UUID!, $relationFilter: RelationFilter) {
    entity(id: $id) {
      relationsList(first: 200, filter: $relationFilter) {
        toEntity {
          id
          name
        }
      }
    }
  }
`);

export const explainerSpacesQuery = graphql(`
  query ExplainerSpaces(
    $ids: [UUID!]!
    $valueFilter: ValueFilter
    $relationFilter: RelationFilter
    $imageFilter: ValueFilter
  ) {
    spaces(filter: { id: { in: $ids } }) {
      id
      type
      topic {
        name
      }
      page {
        ...ExplainerEntityFields
      }
    }
  }
`);

export const explainerBacklinksQuery = graphql(`
  query ExplainerBacklinks($id: UUID!) {
    entity(id: $id) {
      backlinksList(first: 300) {
        type {
          name
        }
        fromEntity {
          id
          name
        }
      }
    }
  }
`);

export const explainerFactQuery = graphql(`
  query ExplainerFact(
    $id: UUID!
    $valueFilter: ValueFilter
    $relationFilter: RelationFilter
    $imageFilter: ValueFilter
  ) {
    entity(id: $id) {
      id
      name
      description
      spaceIds
      valuesList(first: 50, filter: $valueFilter) {
        spaceId
        propertyId
        unit
        property {
          name
          dataTypeName
        }
        text
        integer
        float
        decimal
        boolean
        date
        datetime
        time
        point
      }
      relationsList(first: 200, filter: $relationFilter) {
        spaceId
        typeId
        type {
          name
        }
        toEntity {
          id
          name
          valuesList(first: 1, filter: $imageFilter) {
            text
          }
        }
      }
    }
  }
`);

export const explainerSearchQuery = graphql(`
  query ExplainerSearch($q: String!, $spaceId: UUID, $first: Int, $filter: EntityFilter) {
    search(query: $q, spaceId: $spaceId, first: $first, filter: $filter) {
      id
      name
      description
      spaceIds
      types {
        id
        name
      }
    }
  }
`);

export const explainerSearchSpacesQuery = graphql(`
  query ExplainerSearchSpaces($q: String!, $first: Int) {
    spaces(first: $first, filter: { topic: { name: { includesInsensitive: $q } } }) {
      id
    }
  }
`);

export const explainerEntityCountsQuery = graphql(`
  query ExplainerEntityCounts($ids: [UUID!]!, $first: Int) {
    entities(filter: { id: { in: $ids } }, first: $first) {
      id
      relations {
        totalCount
      }
      backlinks {
        totalCount
      }
      values {
        totalCount
      }
    }
  }
`);
