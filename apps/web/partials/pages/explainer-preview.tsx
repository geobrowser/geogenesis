'use client';

import * as React from 'react';

import { compile } from '~/core/pages/markdoc/compile';

import { RenderPage } from './render-page';

/**
 * Compiles Markdoc source and renders it with the page kit. Loaded lazily (it pulls in Markdoc and the
 * kit); compile errors show above the page, which still renders whatever compiled.
 */
export function ExplainerPreview({ source, draft = false }: { source: string; draft?: boolean }) {
  const compiled = React.useMemo(() => compile(source), [source]);
  return (
    <>
      {compiled.errors.length > 0 && (
        <div className="geo-page">
          <div className="g-block-error" role="alert">
            <b>
              {compiled.errors.length} error{compiled.errors.length === 1 ? '' : 's'} in this page
            </b>
            <ul>
              {compiled.errors.slice(0, 8).map((e, i) => (
                <li key={i}>
                  {e.line ? `Line ${e.line}: ` : ''}
                  {e.message}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <RenderPage doc={compiled.doc} draft={draft} />
    </>
  );
}
