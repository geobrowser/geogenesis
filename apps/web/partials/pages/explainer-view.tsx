'use client';

import * as React from 'react';

import { useRouter } from 'next/navigation';

import { useSpace } from '~/core/hooks/use-space';
import { useSetToast } from '~/core/hooks/use-toast';
import { useUserIsEditing } from '~/core/hooks/use-user-is-editing';
import { ID } from '~/core/id';
import { writeSource } from '~/core/pages/explainer-store';
import { type MdResult, validateMarkdoc } from '~/core/pages/markdoc/validate';
import { MARKDOC_SOURCE_PROPERTY_ID } from '~/core/pages/ontology';
import { buildAuthoringPrompt, issuesText } from '~/core/pages/prompt/build-prompt';
import { useMutate } from '~/core/sync/use-mutate';
import { getRelations, getValues, useValues } from '~/core/sync/use-store';
import { NavUtils } from '~/core/utils/utils';

import { ExplainerPreview } from './explainer-preview';
import './explainer-view.css';
import { MAX_MARKDOC_SOURCE_BYTES, useSourceWriter } from './use-source-writer';

type Props = { entityId: string; spaceId: string; variant: 'route' | 'sidePanel' };

/**
 * An Explainer entity's whole page. Browse mode: the rendered page only. Edit mode (route only):
 * source, live preview and validation, full screen. Loaded lazily by `explainer-template.tsx`.
 */
export function ExplainerView({ entityId, spaceId, variant }: Props) {
  const isEditing = useUserIsEditing(spaceId);
  const source = useStoredSource(entityId, spaceId);

  if (isEditing && variant === 'route') {
    return <ExplainerEditor entityId={entityId} spaceId={spaceId} stored={source ?? ''} />;
  }
  if (!source?.trim()) {
    return (
      <div className="explainer-empty mx-auto max-w-[640px] px-5 text-center text-body text-grey-04">
        This explainer has no page in this space yet. Turn on edit mode to write one.
      </div>
    );
  }
  return (
    <div data-explainer={entityId}>
      <ExplainerPreview source={source} />
    </div>
  );
}

function useStoredSource(entityId: string, spaceId: string): string | null {
  const values = useValues({
    selector: v =>
      ID.equals(v.entity.id, entityId) &&
      ID.equals(v.spaceId, spaceId) &&
      ID.equals(v.property.id, MARKDOC_SOURCE_PROPERTY_ID),
  });
  return values[0]?.value ?? null;
}

const OFFLINE_DELAY_MS = 150;

function ExplainerEditor({ entityId, spaceId, stored }: { entityId: string; spaceId: string; stored: string }) {
  const { storage } = useMutate();
  const router = useRouter();
  const isEditing = useUserIsEditing(spaceId);

  const write = React.useCallback(
    (eid: string, sid: string, source: string) => writeSource(storage, eid, sid, source),
    [storage]
  );

  const { draft, change, flush, tooLarge } = useSourceWriter({ entityId, spaceId, stored, isEditing, write });
  const textarea = React.useRef<HTMLTextAreaElement>(null);

  // Offline checks while typing: syntax, links table, tags and attributes. No network.
  const [offline, setOffline] = React.useState<MdResult | null>(null);
  React.useEffect(() => {
    let alive = true;
    const t = setTimeout(() => {
      validateMarkdoc(draft, { online: false }).then(r => alive && setOffline(r));
    }, OFFLINE_DELAY_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [draft]);

  // Online checks (Geo lookups) on blur and on demand. A newer run supersedes an older one; the
  // older one's requests keep going (they are shared cache entries) but its result is dropped.
  const [online, setOnline] = React.useState<{ source: string; result: MdResult } | null>(null);
  const [checking, setChecking] = React.useState(false);
  const run = React.useRef(0);
  const checkLinks = React.useCallback(() => {
    const id = ++run.current;
    const source = draft;
    setChecking(true);
    validateMarkdoc(source, { online: true })
      .then(result => {
        if (run.current === id) setOnline({ source, result });
      })
      .catch(() => undefined)
      .finally(() => {
        if (run.current === id) setChecking(false);
      });
  }, [draft]);
  React.useEffect(
    () => () => {
      run.current++;
    },
    []
  );

  const shown = online?.source === draft ? online.result : offline;
  const onlineCurrent = online?.source === draft;

  const goToLine = (line: number | undefined) => {
    const el = textarea.current;
    if (!el || !line) return;
    const lines = el.value.split('\n');
    const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0);
    el.focus();
    el.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.scrollTop = Math.max(0, (line - 4) * lineHeight);
  };

  const { space } = useSpace(spaceId);
  const setToast = useSetToast();
  const copy = async (text: string, done: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setToast(<>{done}</>);
    } catch {
      setToast(<>Could not copy to the clipboard.</>);
    }
  };
  const copyPrompt = () =>
    copy(
      buildAuthoringPrompt({ spaceId, spaceName: space?.entity?.name ?? null, entityId, source: draft }),
      'Prompt copied. Paste it into your AI and add what the page should be about.'
    );
  const copyIssues = () =>
    shown && copy(issuesText(shown.errors, shown.warnings), 'Issues copied. Paste them back to your AI.');

  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const deleteExplainer = () => {
    flush();
    for (const v of getValues({ selector: v => ID.equals(v.entity.id, entityId) && ID.equals(v.spaceId, spaceId) })) {
      storage.values.delete(v);
    }
    for (const r of getRelations({
      selector: r => ID.equals(r.fromEntity.id, entityId) && ID.equals(r.spaceId, spaceId),
    })) {
      storage.relations.delete(r);
    }
    router.push(NavUtils.toSpace(spaceId));
  };

  return (
    <div className="explainer-editor border-t border-divider">
      <section className="explainer-editor-source border-r border-divider bg-bg">
        <div className="flex flex-wrap items-center gap-2 border-b border-divider px-4 py-2">
          <span className="text-smallTitle text-text">Explainer source</span>
          <span
            className="rounded-full bg-grey-01 px-2 py-0.5 text-metadata text-grey-04"
            title="Explainers are not published in this version"
          >
            Local only
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={copyPrompt}
            className="rounded-md border border-grey-02 px-2.5 py-1 text-button text-text hover:bg-grey-01"
          >
            Copy prompt for your AI
          </button>
          <button
            type="button"
            onClick={checkLinks}
            disabled={checking}
            className="rounded-md border border-grey-02 px-2.5 py-1 text-button text-text hover:bg-grey-01 disabled:opacity-60"
          >
            {checking ? 'Checking…' : 'Check links'}
          </button>
          {confirmDelete ? (
            <>
              <button
                type="button"
                onClick={deleteExplainer}
                className="rounded-md bg-red-01 px-2.5 py-1 text-button text-white"
              >
                Delete explainer
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded-md px-2 py-1 text-button text-grey-04 hover:bg-grey-01"
              >
                Keep
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="rounded-md px-2 py-1 text-button text-grey-04 hover:bg-grey-01"
            >
              Delete
            </button>
          )}
        </div>
        <textarea
          ref={textarea}
          aria-label="Markdoc source"
          spellCheck={false}
          value={draft}
          onChange={e => change(e.target.value)}
          onBlur={() => {
            flush();
            checkLinks();
          }}
          className="explainer-editor-textarea resize-none bg-white px-4 py-3 font-mono text-[13px] leading-5 text-text outline-none"
        />
        <IssueList
          result={shown}
          online={onlineCurrent}
          checking={checking}
          tooLarge={tooLarge}
          onPick={goToLine}
          onCopy={copyIssues}
        />
      </section>
      <section className="min-w-0 flex-1 overflow-auto bg-white" aria-label="Preview">
        <ExplainerPreview source={draft} />
      </section>
    </div>
  );
}

function IssueList({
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
          <button
            type="button"
            onClick={onCopy}
            className="rounded px-1.5 text-grey-04 hover:bg-grey-01 hover:text-text"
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
