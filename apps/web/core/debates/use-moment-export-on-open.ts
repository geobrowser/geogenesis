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
  const { mutate } = useRequestDebateMomentExport(debateId);
  const askedFor = React.useRef<string | null>(null);
  const openRef = React.useRef(open);

  React.useEffect(() => {
    openRef.current = open;
    if (!open) {
      askedFor.current = null;
      return;
    }
    if (askedFor.current === debateId) return;
    askedFor.current = debateId;
    void Promise.resolve(refetchMedia()).then(read => {
      // Closed before the read came back: whoever opens it next asks for themselves.
      if (!openRef.current || !read || read.isError) return;
      if (read.data?.moment_export?.status === 'unavailable') mutate();
    });
  }, [open, debateId, refetchMedia, mutate]);
}
