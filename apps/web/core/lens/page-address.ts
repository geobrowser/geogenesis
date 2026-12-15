import { cleanSourceUrl, parseXPostUrl } from '~/core/templates/source-add/source-url';

/**
 * The address flags and their Articles store, and the extension looks up: `cleanSourceUrl` with an X post's
 * username lowercased. The extension copies page-address.test.ts's vectors.
 */
export function lensPageAddress(url: string): string | null {
  const clean = cleanSourceUrl(url);
  if (!clean) return null;
  const post = parseXPostUrl(clean);
  return post ? `https://x.com/${post.user.toLowerCase()}/status/${post.statusId}` : clean;
}
