import { IS_DEBATES_APP } from '~/core/environment/app-variant';

/**
 * Defaults a server component needs to read. `feature-flags.ts` is a client module, so a server
 * import of it gets a reference rather than the value; the definition there reads its default here.
 */

/** `'true'`/`'1'` or `'false'`/`'0'` from an env var; anything else keeps the code default. */
export function envFlagDefault(value: string | undefined, codeDefault: boolean): boolean {
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return codeDefault;
}

/**
 * `exploreRedesign` (GEO-3963): `NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT`, else on in the debates build and off
 * in Genesis, so launch and rollback are an env change and a redeploy. The flag definition, the head-script mark and the Explore
 * document's preloads all read this one value.
 */
export const EXPLORE_REDESIGN_ENABLED_BY_DEFAULT = envFlagDefault(
  process.env.NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT,
  IS_DEBATES_APP
);
