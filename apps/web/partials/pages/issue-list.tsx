'use client';

import type { MdResult } from '~/core/pages/markdoc/validate';

import { MAX_MARKDOC_SOURCE_BYTES } from './use-source-writer';

export function IssueList({
  result,
  online,
  checking,
  tooLarge,
  onPick,
  onCopy,
}: {
  result: MdResult | null;
  online: boolean;
  checking: boolean;
  tooLarge: boolean;
  onPick: (line: number | undefined) => void;
  onCopy: () => void;
}) {
  const errors = result?.errors ?? [];
  const warnings = result?.warnings ?? [];
  return (
    <div
      className="explainer-editor-issues overflow-auto border-t border-divider px-4 py-2 text-metadata"
      aria-live="polite"
    >
      <div className="mb-1 flex items-center gap-2 text-grey-04">
        <span className={errors.length ? 'text-red-01' : 'text-green'}>
          {errors.length} error{errors.length === 1 ? '' : 's'}
        </span>
        <span>
          · {warnings.length} warning{warnings.length === 1 ? '' : 's'}
        </span>
        <span>· {online ? 'links checked' : checking ? 'checking links…' : 'links not checked yet'}</span>
        <span className="flex-1" />
        {errors.length + warnings.length > 0 ? (
          // A running link check can still add issues: copying now would paste an incomplete list.
          <button
            type="button"
            onClick={onCopy}
            disabled={checking}
            title={checking ? 'Wait for the link check to finish' : undefined}
            className="rounded px-1.5 text-grey-04 hover:bg-grey-01 hover:text-text disabled:opacity-50 disabled:hover:bg-transparent"
          >
            Copy issues
          </button>
        ) : null}
      </div>
      {tooLarge ? (
        <p className="text-red-01">
          The source is over {MAX_MARKDOC_SOURCE_BYTES / 1024} KB. That change was not applied; shorten the page.
        </p>
      ) : null}
      <ul className="space-y-1">
        {[
          ...errors.map(i => ({ ...i, kind: 'error' as const })),
          ...warnings.map(i => ({ ...i, kind: 'warning' as const })),
        ].map((issue, i) => (
          <li key={i}>
            <button
              type="button"
              onClick={() => onPick(issue.line)}
              className={`w-full text-left hover:underline ${issue.kind === 'error' ? 'text-red-01' : 'text-grey-04'}`}
            >
              {issue.line ? `Line ${issue.line}` : 'Page'}
              {issue.tag ? ` {% ${issue.tag} %}` : ''}: {issue.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
