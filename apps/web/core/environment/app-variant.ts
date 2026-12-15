/** Build-time product selection. Keep this module free of wallet and server dependencies. */
export const IS_DEBATES_APP = process.env.NEXT_PUBLIC_APP_VARIANT === 'debates';

export const DEBATES_ORIGIN = 'https://debates.geobrowser.io';
export const APP_ORIGIN = IS_DEBATES_APP ? DEBATES_ORIGIN : 'https://www.geobrowser.io';
export const APP_METADATA_ORIGIN = IS_DEBATES_APP ? DEBATES_ORIGIN : 'https://geobrowser.io';
export const APP_NAME = IS_DEBATES_APP ? 'Geo Debates' : 'Geo Genesis';
/** The logo link's name, and the word beside the mark on phones. */
export const APP_BRAND_LABEL = IS_DEBATES_APP ? 'Geo Debates' : 'Geo';
export const APP_BRAND_WORD = IS_DEBATES_APP ? 'Debates' : 'Geo';
/** This build serves the terms itself (`/terms`, from the marketing deployment); Genesis links to them. */
export const APP_TERMS_URL = IS_DEBATES_APP ? '/terms' : 'https://www.geobrowser.io/terms';
export const APP_MANIFEST_PATH = IS_DEBATES_APP ? '/debates.webmanifest' : '/static/site.webmanifest';
export const APP_DESCRIPTION = IS_DEBATES_APP
  ? 'Explore ideas, debate politics, join community calls, and vote on claims with your community.'
  : "Browse and organize the world's public knowledge and information in a decentralized way.";

function browserOrigin() {
  const value = process.env.NEXT_PUBLIC_BROWSER_ORIGIN || 'https://browser.geobrowser.io';
  const url = new URL(value);
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      'NEXT_PUBLIC_BROWSER_ORIGIN must be an http(s) origin without a path, credentials, query, or fragment'
    );
  }
  if (IS_DEBATES_APP && url.origin === DEBATES_ORIGIN) {
    throw new Error('NEXT_PUBLIC_BROWSER_ORIGIN must point to the separate browser app');
  }
  return url.origin;
}

export const BROWSER_ORIGIN = browserOrigin();
