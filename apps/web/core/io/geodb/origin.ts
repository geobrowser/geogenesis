// No imports, so Sentry's config can use it without loading the GeoDB client.
export const DEFAULT_GEODB_API_ORIGIN = 'https://tables.geobrowser.io';

/** Resolves the configured Geo Knowledge (GeoDB) API origin for server-side requests. */
export function getGeoDbApiOrigin(): string {
  const configured =
    process.env.GEO_KNOWLEDGE_API_URL?.trim() ||
    process.env.NEXT_PUBLIC_GEO_KNOWLEDGE_API_URL?.trim() ||
    DEFAULT_GEODB_API_ORIGIN;
  return configured.replace(/\/+$/, '');
}
