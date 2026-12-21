'use client';

import * as React from 'react';

import { useRouter } from 'next/navigation';

/**
 * Sends a link Explore has no card for to the entity's own page, campaign and share tags kept. It
 * replaces the entry, so Back doesn't return to the link and come straight here again.
 */
export function OpenLinkedPage({ page }: { page: string }) {
  const router = useRouter();
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    for (const key of ['entry', 'debate']) params.delete(key);
    router.replace(params.size > 0 ? `${page}?${params}` : page);
  }, [page, router]);
  return null;
}
