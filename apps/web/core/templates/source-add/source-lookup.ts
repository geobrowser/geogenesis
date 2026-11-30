import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { Effect } from 'effect';
import { parse } from 'graphql';

import { ID } from '~/core/id';
import { graphql } from '~/core/io/graphql-client';
import { COVERAGE_TYPE_IDS } from '~/core/topics/ontology';

import { TEMPLATE_ONTOLOGY, publicationFromUrl } from '../ontology';
import { sourceHostname, sourceUrlVariants } from './source-url';

/** A source entity that already exists, and the space its page opens in. */
export type SourceMatch = { id: string; name: string; spaceId: string };

/** How a page's Sources section reads a source: the page's `Sources`, or (a Topic) the source's `Topics`. */
export type SourceLinkDirection = 'page-to-source' | 'source-to-page';

export function sourceLinkProperty(direction: SourceLinkDirection): { id: string; name: string } {
  return direction === 'page-to-source'
    ? { id: TEMPLATE_ONTOLOGY.SOURCES_PROPERTY_ID, name: 'Sources' }
    : { id: TEMPLATE_ONTOLOGY.TOPICS_PROPERTY_ID, name: 'Topics' };
}

type UrlMatches = {
  values?: {
    entityId: string;
    spaceId: string;
    entity?: { name?: string | null; spaceIds?: string[] | null } | null;
  }[];
};

const SOURCES_BY_URL = parse(/* GraphQL */ `
  query TemplateSourcesByUrl($propertyId: UUID!, $urls: [String!]!, $typeIds: [UUID!]!) {
    values(
      first: 50
      filter: { propertyId: { is: $propertyId }, text: { in: $urls }, entity: { typeIds: { overlaps: $typeIds } } }
    ) {
      entityId
      spaceId
      entity {
        name
        spaceIds
      }
    }
  }
`) as TypedDocumentNode<UrlMatches, { propertyId: string; urls: string[]; typeIds: string[] }>;

const SOURCE_LINKS = parse(/* GraphQL */ `
  query TemplateSourceLinks($typeId: UUID!, $fromIds: [UUID!]!, $toIds: [UUID!]!, $spaceIds: [UUID!]!) {
    relations(
      first: 50
      filter: {
        typeId: { is: $typeId }
        fromEntityId: { in: $fromIds }
        toEntityId: { in: $toIds }
        spaceId: { in: $spaceIds }
      }
    ) {
      fromEntityId
      toEntityId
    }
  }
`) as TypedDocumentNode<
  { relations?: { fromEntityId: string; toEntityId: string }[] },
  { typeId: string; fromIds: string[]; toIds: string[]; spaceIds: string[] }
>;

const PUBLISHERS_BY_NAME = parse(/* GraphQL */ `
  query TemplatePublishersByName($name: String!, $typeId: UUID!, $urlPropertyIds: [UUID!]!) {
    entities(first: 10, filter: { name: { isInsensitive: $name }, typeIds: { overlaps: [$typeId] } }) {
      id
      name
      spaceIds
      valuesList(filter: { propertyId: { in: $urlPropertyIds } }) {
        text
      }
    }
  }
`) as TypedDocumentNode<
  {
    entities?: {
      id: string;
      name?: string | null;
      spaceIds?: string[] | null;
      valuesList?: { text?: string | null }[] | null;
    }[];
  },
  { name: string; typeId: string; urlPropertyIds: string[] }
>;

type Candidate = SourceMatch & { spaces: string[] };

export type SourceLookup =
  /** Already one of the page's sources, or the page itself. */
  | { kind: 'duplicate'; match: SourceMatch; isPage: boolean }
  /** In the graph, not on this page. */
  | { kind: 'existing'; match: SourceMatch }
  | { kind: 'new' };

/**
 * What the graph already has for a link. Throws when it can't be read: without the answer a publish
 * could duplicate a source, so the add fails and can be retried.
 */
export async function lookUpSource({
  url,
  pageId,
  direction,
  pageSpaceId,
  viewerSpaceId,
  listedIds = [],
}: {
  url: string;
  pageId: string;
  direction: SourceLinkDirection;
  pageSpaceId: string;
  viewerSpaceId: string;
  /** Rows the section shows. Not all come from the link relation (a Topic also lists its Stories). */
  listedIds?: readonly string[];
}): Promise<SourceLookup> {
  const rows = await Effect.runPromise(
    graphql({
      query: SOURCES_BY_URL,
      decoder: data => data.values ?? [],
      variables: {
        propertyId: TEMPLATE_ONTOLOGY.WEB_URL_PROPERTY_ID,
        urls: sourceUrlVariants(url),
        typeIds: COVERAGE_TYPE_IDS.map(ID.uuidToHex),
      },
    })
  );
  if (rows.length === 0) return { kind: 'new' };

  // One entity has a row per space its Web URL was written in.
  const byId = new Map<string, Candidate>();
  for (const row of rows) {
    const key = ID.uuidToHex(row.entityId);
    const entry = byId.get(key);
    if (entry) entry.spaces.push(row.spaceId);
    else {
      byId.set(key, {
        id: row.entityId,
        name: row.entity?.name?.trim() || sourceHostname(url),
        spaceId: row.spaceId,
        spaces: [row.spaceId],
      });
    }
  }
  const home = (candidate: Candidate): SourceMatch => {
    const spaceId =
      [pageSpaceId, viewerSpaceId].find(id => candidate.spaces.some(space => ID.equals(space, id))) ??
      candidate.spaceId;
    return { id: candidate.id, name: candidate.name, spaceId };
  };
  const candidates = [...byId.values()];

  const page = candidates.find(candidate => ID.equals(candidate.id, pageId));
  if (page) return { kind: 'duplicate', match: home(page), isPage: true };

  const listed = candidates.find(candidate => listedIds.some(id => ID.equals(id, candidate.id)));
  if (listed) return { kind: 'duplicate', match: home(listed), isPage: false };

  const ids = candidates.map(candidate => candidate.id);
  const fromPage = direction === 'page-to-source';
  const links = await Effect.runPromise(
    graphql({
      query: SOURCE_LINKS,
      decoder: data => data.relations ?? [],
      variables: {
        typeId: sourceLinkProperty(direction).id,
        fromIds: fromPage ? [pageId] : ids,
        toIds: fromPage ? ids : [pageId],
        spaceIds: [...new Set([pageSpaceId, viewerSpaceId])],
      },
    })
  );
  const linked = candidates.find(candidate =>
    links.some(link => ID.equals(fromPage ? link.toEntityId : link.fromEntityId, candidate.id))
  );
  if (linked) return { kind: 'duplicate', match: home(linked), isPage: false };

  // The page's own space first, then the viewer's, then whichever most spaces have published.
  const rank = (candidate: Candidate) =>
    candidate.spaces.some(id => ID.equals(id, pageSpaceId))
      ? Infinity
      : candidate.spaces.some(id => ID.equals(id, viewerSpaceId))
        ? Number.MAX_SAFE_INTEGER
        : candidate.spaces.length;
  const best = candidates.reduce((a, b) => (rank(b) > rank(a) ? b : a));
  return { kind: 'existing', match: home(best) };
}

function sameSite(candidate: string | null | undefined, url: string): boolean {
  if (!candidate) return false;
  try {
    const host = sourceHostname(/^https?:/i.test(candidate) ? candidate : `https://${candidate}`);
    const linkHost = sourceHostname(url);
    return linkHost === host || linkHost.endsWith(`.${host}`);
  } catch {
    return false;
  }
}

const squash = (text: string | undefined) => (text ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/**
 * The existing Publisher a page's site name refers to, or null. A page can claim any name, so the
 * publisher must also own the link's domain (its Website, or a name that is the domain). Best effort:
 * never creates one, and a source without it shows its domain as the publisher.
 */
export async function findPublisher(siteName: string | null, url: string): Promise<SourceMatch | null> {
  if (!siteName) return null;
  try {
    const publishers = await Effect.runPromise(
      graphql({
        query: PUBLISHERS_BY_NAME,
        decoder: data => data.entities ?? [],
        variables: {
          name: siteName,
          typeId: TEMPLATE_ONTOLOGY.PUBLISHER_TYPE_ID,
          urlPropertyIds: [TEMPLATE_ONTOLOGY.WEBSITE_PROPERTY_ID, TEMPLATE_ONTOLOGY.WEB_URL_PROPERTY_ID],
        },
      })
    );
    const isDomainName = squash(siteName) === squash(publicationFromUrl(url));
    const owned = publishers
      .filter(({ spaceIds }) => (spaceIds?.length ?? 0) > 0)
      .filter(({ valuesList }) => {
        const sites = (valuesList ?? []).filter(({ text }) => text?.trim());
        return sites.length > 0 ? sites.some(({ text }) => sameSite(text?.trim(), url)) : isDomainName;
      })
      .sort((a, b) => b.spaceIds!.length - a.spaceIds!.length)[0];
    return owned ? { id: owned.id, name: owned.name ?? siteName, spaceId: owned.spaceIds![0]! } : null;
  } catch {
    return null;
  }
}
