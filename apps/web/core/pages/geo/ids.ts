// Well-known Geo system IDs (from @geoprotocol/geo-sdk SystemIds). IDs are 32-char hex, no dashes.
export const SystemIds = {
  NAME: 'a126ca530c8e48d5b88882c734c38935',
  DESCRIPTION: '9b1f76ff9711404c861e59dc3fa7d037',
  TYPES: '8f151ba4de204e3c9cb499ddf96f48f1',
  PROPERTIES: '01412f8381894ab1836565c7fd358cc1',
  COVER: '34f535072e6b42c5a84443981a77cfa2',
  AVATAR: '1155befffad549b7a2e0da4777b8792c',
  IMAGE_URL: '8a743832c0944a62b6650c3cc2f9c7bc',
  IMAGE_TYPE: 'ba4e41460010499da0a3caaa7f579d0e',
} as const;

export const GEO_API = 'https://api-testnet.geobrowser.io/graphql';
export const IPFS_GATEWAY = 'https://mature-tomato-basilisk.myfilebase.com/ipfs/';
export const GEO_BROWSER = 'https://www.geobrowser.io';

/** Normalize an ID: strip dashes, lowercase. Returns null if not a 32-hex id. */
export function normalizeId(id: string): string | null {
  const s = id.trim().replace(/-/g, '').toLowerCase();
  return /^[0-9a-f]{32}$/.test(s) ? s : null;
}

export function isId(id: unknown): id is string {
  return typeof id === 'string' && normalizeId(id) !== null;
}

export function imageUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith('ipfs://')) return IPFS_GATEWAY + value.slice('ipfs://'.length);
  if (value.startsWith('http://') || value.startsWith('https://')) return value;
  return undefined;
}

export function entityUrl(id: string, spaceId?: string): string {
  return spaceId ? `${GEO_BROWSER}/space/${spaceId}/${id}` : `${GEO_BROWSER}/space/root/${id}`;
}
