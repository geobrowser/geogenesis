'use client';

import * as React from 'react';

import { createPromiseTtlCache } from '~/core/utils/promise-ttl-cache';
import { getImageHash, isOptimizableImageSrc } from '~/core/utils/utils';

import { NativeGeoImage } from '~/design-system/geo-image';

import { fetchSourcePreview } from '../source-add/source-preview';

// Share reads across cards and back-navigation; never grow with an infinite list.
const previews = createPromiseTtlCache<string | null>({ ttlMs: 5 * 60 * 1000, maxEntries: 128 });

/** Stored covers win. Older articles without one can use their publisher's preview image. */
export function SourceCardImage({
  value,
  pageUrl,
  title,
  enabled,
  children,
}: {
  value?: string;
  pageUrl?: string;
  title: string;
  enabled: boolean;
  children?: (image: React.ReactNode) => React.ReactNode;
}) {
  const [preview, setPreview] = React.useState<{ pageUrl: string; imageUrl: string | null }>();
  React.useEffect(() => {
    if (value || !pageUrl || !enabled) return;
    let disposed = false;
    void previews
      .get(pageUrl, async () => (await fetchSourcePreview(pageUrl))?.imageUrl ?? null)
      .then(imageUrl => {
        if (!disposed) setPreview({ pageUrl, imageUrl });
      });
    return () => {
      disposed = true;
    };
  }, [value, pageUrl, enabled]);

  const src = value || (preview?.pageUrl === pageUrl ? preview?.imageUrl : null);
  if (!src) return null;
  // Some adapters already resolved ipfs:// to our primary gateway. Restore the URI so a gateway
  // failure can use NativeGeoImage's fallback chain instead of leaving a broken image.
  const hash = getImageHash(src);
  const imageValue = hash !== src && isOptimizableImageSrc(src) ? `ipfs://${hash}` : src;
  const image = (
    <NativeGeoImage
      value={imageValue}
      alt={title}
      loading="lazy"
      decoding="async"
      className="aspect-[16/9] w-full rounded-lg object-cover"
    />
  );
  return children ? children(image) : image;
}
