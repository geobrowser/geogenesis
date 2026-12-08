/**
 * Gate for the GeoDB space templates (client-safe). On only in Vercel previews and `next dev`, so an
 * unset env reads as off; `NEXT_PUBLIC_GEODB_SPACES_ENABLED` overrides per deployment, this cookie per browser.
 */
export const GEODB_SPACES_COOKIE = 'geo-geodb-spaces';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

type GateEnv = { flag?: string; vercelEnv?: string; nodeEnv?: string };

export function geoDbSpacesDefault(
  env: GateEnv = {
    // Literal references so Next inlines them into the client bundle.
    flag: process.env.NEXT_PUBLIC_GEODB_SPACES_ENABLED,
    vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV,
    nodeEnv: process.env.NODE_ENV,
  }
): boolean {
  const flag = env.flag?.trim().toLowerCase();
  if (flag === 'true' || flag === '1') return true;
  if (flag === 'false' || flag === '0') return false;
  return env.vercelEnv === 'preview' || env.nodeEnv === 'development';
}

/** `'1'` or `'0'` from the cookie wins; anything else falls back to the deployment default. */
export function resolveGeoDbSpacesEnabled(
  cookieValue: string | null | undefined,
  defaultEnabled: boolean = geoDbSpacesDefault()
): boolean {
  if (cookieValue === '1') return true;
  if (cookieValue === '0') return false;
  return defaultEnabled;
}

export function readGeoDbSpacesCookie(): string | null {
  if (typeof document === 'undefined') return null;
  for (const part of document.cookie.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === GEODB_SPACES_COOKIE) return rest.join('=');
  }
  return null;
}

const listeners = new Set<() => void>();

/** For `useSyncExternalStore`: called after every `writeGeoDbSpacesCookie`. */
export function subscribeGeoDbSpacesCookie(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The gate as this browser sees it now. */
export function readGeoDbSpacesEnabled(): boolean {
  return resolveGeoDbSpacesEnabled(readGeoDbSpacesCookie());
}

/** `null` clears the override. */
export function writeGeoDbSpacesCookie(enabled: boolean | null) {
  if (typeof document === 'undefined') return;
  document.cookie =
    enabled === null
      ? `${GEODB_SPACES_COOKIE}=; path=/; max-age=0; samesite=lax`
      : `${GEODB_SPACES_COOKIE}=${enabled ? '1' : '0'}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
  for (const listener of listeners) listener();
}
