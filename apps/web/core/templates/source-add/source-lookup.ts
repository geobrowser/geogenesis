import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import type { TypedDocumentNode } from '@graphql-typed-document-node/core';

import { Effect } from 'effect';
import { parse } from 'graphql';

import { ID } from '~/core/id';
import { graphql } from '~/core/io/graphql-client';
import { fetchSpaceTypes } from '~/core/io/subgraph/fetch-personal-space-ids';
import { COVERAGE_TYPE_IDS } from '~/core/topics/ontology';
import { normId } from '~/core/utils/norm-id';

import { type IngestionLink, ingestionLinkEnds } from '../adapters/source-ingestion-links';
import { TEMPLATE_ONTOLOGY, publicationFromUrl } from '../ontology';
import { sourceHostname, sourceUrlVariants } from './source-url';

/** A source entity that already exists, and the space its page opens in. */
export type SourceMatch = { id: string; name: string; spaceId: string };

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
      first: 1000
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
  query TemplatePublishersByName($name: String!, $typeId: UUID!, $propertyIds: [UUID!]!) {
    entities(first: 100, filter: { name: { isInsensitive: $name }, typeIds: { overlaps: [$typeId] } }) {
      id
      name
      valuesList(filter: { propertyId: { in: $propertyIds } }) {
        propertyId
        spaceId
        text
      }
    }
  }
`) as TypedDocumentNode<
  {
    entities?: {
      id: string;
      name?: string | null;
      valuesList?: { propertyId: string; spaceId: string; text?: string | null }[] | null;
    }[];
  },
  { name: string; typeId: string; propertyIds: string[] }
>;

type Candidate = SourceMatch & { spaces: string[] };

/** The page's space and the viewer's own. */
type OwnSpaces = { pageSpaceId: string; viewerSpaceId: string };

/**
 * Which spaces an existing entity may be reused from: the page's, the viewer's own, or a public one.
 * Never only someone else's personal space, which its owner alone controls.
 */
async function reusableSpaces(
  spaceIds: readonly string[],
  { pageSpaceId, viewerSpaceId }: OwnSpaces
): Promise<(spaceId: string) => boolean> {
  const isOwn = (id: string) => ID.equals(id, pageSpaceId) || ID.equals(id, viewerSpaceId);
  const types = await fetchSpaceTypes(spaceIds.filter(id => !isOwn(id)));
  return id => isOwn(id) || types.get(normId(id)) === 'DAO';
}

function home({ id, name, spaceId, spaces }: Candidate, { pageSpaceId, viewerSpaceId }: OwnSpaces): SourceMatch {
  const own = [pageSpaceId, viewerSpaceId].find(ownId => spaces.some(space => ID.equals(space, ownId)));
  return { id, name, spaceId: own ?? spaceId };
}

/** The page space's candidate first, then the viewer's, then whichever most public spaces have published. */
function preferred(candidates: readonly Candidate[], own: OwnSpaces): SourceMatch | null {
  const rank = ({ spaces }: Candidate) =>
    spaces.some(id => ID.equals(id, own.pageSpaceId))
      ? Infinity
      : spaces.some(id => ID.equals(id, own.viewerSpaceId))
        ? Number.MAX_SAFE_INTEGER
        : spaces.length;
  const [first, ...rest] = candidates;
  return first
    ? home(
        rest.reduce((a, b) => (rank(b) > rank(a) ? b : a), first),
        own
      )
    : null;
}

export type SourceLookup =
  /** Already one of the page's sources, or the page itself. */
  | { kind: 'duplicate'; match: SourceMatch; isPage: boolean }
  /** Not on this page, but in its space, the viewer's own, or a public space. */
  | { kind: 'existing'; match: SourceMatch }
  | { kind: 'new' };

/**
 * What the graph already has for a link. Throws when it can't be read: without the answer a publish
 * could duplicate a source, so the add fails and can be retried.
 */
export async function lookUpSource({
  url,
  link,
  pageSpaceId,
  viewerSpaceId,
  listedIds = [],
}: {
  url: string;
  link: IngestionLink;
  /** Rows the section shows. Not all come from the link relation (a Topic also lists its Stories). */
  listedIds?: readonly string[];
} & OwnSpaces): Promise<SourceLookup> {
  const candidates = await sourceCandidates(url);
  if (candidates.length === 0) return { kind: 'new' };
  const own = { pageSpaceId, viewerSpaceId };

  const page = candidates.find(candidate => ID.equals(candidate.id, link.targetEntityId));
  if (page) return { kind: 'duplicate', match: home(page, own), isPage: true };

  const listed = candidates.find(candidate => listedIds.some(id => ID.equals(id, candidate.id)));
  if (listed) return { kind: 'duplicate', match: home(listed, own), isPage: false };

  const ends = candidates.map(candidate => ingestionLinkEnds(link, candidate));
  const links = await Effect.runPromise(
    graphql({
      query: SOURCE_LINKS,
      decoder: data => data.relations ?? [],
      variables: {
        typeId: link.propertyId,
        fromIds: [...new Set(ends.map(({ from }) => from.id))],
        toIds: [...new Set(ends.map(({ to }) => to.id))],
        spaceIds: [...new Set([pageSpaceId, viewerSpaceId])],
      },
    })
  );
  const linked = candidates.find((_, index) => {
    const { from, to } = ends[index]!;
    return links.some(found => ID.equals(found.fromEntityId, from.id) && ID.equals(found.toEntityId, to.id));
  });
  if (linked) return { kind: 'duplicate', match: home(linked, own), isPage: false };

  const existing = await reusableCandidate(candidates, own);
  return existing ? { kind: 'existing', match: existing } : { kind: 'new' };
}

/**
 * An existing source for a link with no page around it: from the viewer's own space or a public one.
 * Throws when the graph can't be read, as {@link lookUpSource} does.
 */
export async function findReusableSource({
  url,
  viewerSpaceId,
}: {
  url: string;
  viewerSpaceId: string;
}): Promise<SourceMatch | null> {
  const candidates = await sourceCandidates(url);
  if (candidates.length === 0) return null;
  return reusableCandidate(candidates, { pageSpaceId: viewerSpaceId, viewerSpaceId });
}

/** Source entities whose Web URL is this link, each with every space it was written in. */
async function sourceCandidates(url: string): Promise<Candidate[]> {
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
  return [...byId.values()];
}

async function reusableCandidate(candidates: readonly Candidate[], own: OwnSpaces): Promise<SourceMatch | null> {
  const isReusable = await reusableSpaces(
    candidates.flatMap(candidate => candidate.spaces),
    own
  );
  const reusable = candidates.flatMap(candidate => {
    const spaces = candidate.spaces.filter(isReusable);
    return spaces[0] ? [{ ...candidate, spaceId: spaces[0], spaces }] : [];
  });
  return preferred(reusable, own);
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
 * The existing Publisher a site name refers to, or null; never creates one. A page can claim any name,
 * so the publisher must also own the link's domain, as reusable spaces tell it: its Website, or its name.
 */
export async function findPublisher(siteName: string | null, url: string, own: OwnSpaces): Promise<SourceMatch | null> {
  if (!siteName) return null;
  try {
    const publishers = await Effect.runPromise(
      graphql({
        query: PUBLISHERS_BY_NAME,
        decoder: data => data.entities ?? [],
        variables: {
          name: siteName,
          typeId: TEMPLATE_ONTOLOGY.PUBLISHER_TYPE_ID,
          propertyIds: [
            SystemIds.NAME_PROPERTY,
            TEMPLATE_ONTOLOGY.WEBSITE_PROPERTY_ID,
            TEMPLATE_ONTOLOGY.WEB_URL_PROPERTY_ID,
          ],
        },
      })
    );
    const isReusable = await reusableSpaces(
      publishers.flatMap(({ valuesList }) => (valuesList ?? []).map(value => value.spaceId)),
      own
    );
    const isDomainName = squash(siteName) === squash(publicationFromUrl(url));
    const owned = publishers.flatMap(({ id, name, valuesList }): Candidate[] => {
      const values = (valuesList ?? []).filter(value => value.text?.trim() && isReusable(value.spaceId));
      const isName = (value: (typeof values)[number]) => ID.equals(value.propertyId, SystemIds.NAME_PROPERTY);
      const sites = values.filter(value => !isName(value));
      const proof =
        sites.length > 0
          ? sites.filter(site => sameSite(site.text?.trim(), url))
          : values.filter(value => isDomainName && squash(value.text ?? '') === squash(siteName));
      const spaces = [...new Set(proof.map(value => value.spaceId))];
      return spaces[0] ? [{ id, name: name ?? siteName, spaceId: spaces[0], spaces }] : [];
    });
    return preferred(owned, own);
  } catch {
    return null;
  }
}
