'use client';

import * as React from 'react';

import cx from 'classnames';
import { diffLines } from 'diff';

import { MARKDOC_SOURCE_PROPERTY_ID } from '~/core/pages/ontology';

/** Long text values shown as source: line breaks kept, line-level diff, scrollable. */
const SOURCE_PROPERTY_IDS: ReadonlySet<string> = new Set([MARKDOC_SOURCE_PROPERTY_ID]);

export function isSourceProperty(propertyId: string): boolean {
  return SOURCE_PROPERTY_IDS.has(propertyId.replace(/-/g, '').toLowerCase());
}

export function SourceDiffDisplay({
  before,
  after,
  side,
}: {
  before: string | null;
  after: string | null;
  side: 'before' | 'after';
}) {
  const chunks = React.useMemo(() => diffLines(before ?? '', after ?? ''), [before, after]);
  return (
    <pre
      data-testid="source-diff"
      className="mt-1 max-h-[360px] overflow-auto rounded border border-grey-02 bg-grey-01 p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap text-text"
    >
      {chunks.map((chunk, i) => {
        if (side === 'before' && chunk.added) return null;
        if (side === 'after' && chunk.removed) return null;
        return (
          <span
            key={i}
            className={cx('block', chunk.added && 'bg-added', chunk.removed && 'bg-deleted line-through decoration-1')}
          >
            {/* A block per chunk ends its last line; a lone blank line keeps its height. */}
            {chunk.value.replace(/\n$/, '') || ' '}
          </span>
        );
      })}
    </pre>
  );
}
