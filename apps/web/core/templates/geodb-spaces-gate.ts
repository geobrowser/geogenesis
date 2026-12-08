/**
 * Gate for the GeoDB-backed space templates (Travel).
 *
 * Client-safe: no `next/headers`. The server reads the cookie in `geodb-spaces-gate.server.ts`;
 * client chrome reads it with `useGeoDbSpacesEnabled`.
 *
 * Default: on everywhere except a Vercel production deployment. `NEXT_PUBLIC_GEODB_SPACES_ENABLED`
 * (`true`/`false`) overrides the default for a whole deployment. The cookie overrides both for one
 * browser, and is set from the feature flags dialog.
 */
export const GEODB_SPACES_COOKIE = 'geo-geodb-spaces';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

type GateEnv = { flag?: string; vercelEnv?: string };

export function geoDbSpacesDefault(
  env: GateEnv = {
    // Literal references so Next inlines them into the client bundle.
    flag: process.env.NEXT_PUBLIC_GEODB_SPACES_ENABLED,
    vercelEnv: process.env.NEXT_PUBLIC_VERCEL_ENV,
  }
): boolean {
  const flag = env.flag?.trim().toLowerCase();
  if (flag === 'true' || flag === '1') return true;
  if (flag === 'false' || flag === '0') return false;
  return env.vercelEnv !== 'production';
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

/** `null` clears the override. */
export function writeGeoDbSpacesCookie(enabled: boolean | null) {
  if (typeof document === 'undefined') return;
  if (enabled === null) {
    document.cookie = `${GEODB_SPACES_COOKIE}=; path=/; max-age=0; samesite=lax`;
    return;
  }
  document.cookie = `${GEODB_SPACES_COOKIE}=${enabled ? '1' : '0'}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax`;
}
