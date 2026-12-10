import { cleanSourceUrl, parseXPostUrl } from '~/core/templates/source-add/source-url';

/**
 * The address a flag and its Articles store, and the extension looks flags up by: `cleanSourceUrl`,
 * with an X post's username lowercased, since X ignores its case. Null if the link can't be cleaned.
 * The extension copies page-address.test.ts's vectors into its own drift test.
 */
export function lensPageAddress(url: string): string | null {
  const clean = cleanSourceUrl(url);
  if (!clean) return null;
  const post = parseXPostUrl(clean);
  return post ? `https://x.com/${post.user.toLowerCase()}/status/${post.statusId}` : clean;
}
