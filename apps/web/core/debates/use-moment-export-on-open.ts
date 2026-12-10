'use client';

import * as React from 'react';

import type { DebateMediaResponse } from '~/core/debates/api';
import { useRequestDebateMomentExport } from '~/core/debates/hooks';

type MediaRead = { data?: DebateMediaResponse; isError?: boolean } | undefined;

/**
 * GEO-3925. Each time the download step opens, read the media again, and if that fresh read says no
 * moments files exist or are coming (`unavailable`), ask geo-chat to make them, once per opening.
 *
 * Only the fresh read counts: the cached one can be minutes old. `preparing`, `ready` or no
 * `moment_export` at all asks nothing. A refused request answers `unavailable` again, and a failed or
 * rate-limited one changes nothing; neither is retried until the step opens again.
 */
export function useMomentExportOnOpen(
  debateId: string,
  open: boolean,
  refetchMedia: () => Promise<MediaRead> | MediaRead | void
) {
  const { requestIfUnavailable } = useRequestDebateMomentExport();
  // The opening in progress. Each opening is its own object, so a read that comes back after the step
  // closed, reopened or moved to another debate can tell it is no longer the current one.
  const opening = React.useRef<{ debateId: string } | null>(null);

  React.useEffect(() => {
    if (!open) {
      opening.current = null;
      return;
    }
    if (opening.current?.debateId === debateId) return;
    const current = { debateId };
    opening.current = current;
    void Promise.resolve(refetchMedia()).then(read => {
      // That opening is over: whichever one replaced it asks for itself.
      if (opening.current !== current || !read || read.isError) return;
      if (read.data?.moment_export?.status === 'unavailable') requestIfUnavailable(debateId);
    });
  }, [open, debateId, refetchMedia, requestIfUnavailable]);
}
