import { MAX_SOURCE_URL_CHARS } from './source-url';

/** What a link's page says about itself. Every field is the page's own word, so none is trusted as identity. */
export type SourcePreview = {
  title: string | null;
  siteName: string | null;
  /** ISO instant. */
  publishedAt: string | null;
  /** Publisher-supplied preview; optional when the page has no usable image. */
  imageUrl?: string;
};

const PREVIEW_TIMEOUT_MS = 10_000;

/** The page's metadata, or null when it can't be read: the link is then published under its hostname. */
export async function fetchSourcePreview(url: string): Promise<SourcePreview | null> {
  if (url.length > MAX_SOURCE_URL_CHARS) return null;
  try {
    const response = await fetch('/api/templates/source-preview', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(PREVIEW_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const { preview } = (await response.json()) as { preview?: SourcePreview | null };
    return preview ?? null;
  } catch {
    return null;
  }
}
