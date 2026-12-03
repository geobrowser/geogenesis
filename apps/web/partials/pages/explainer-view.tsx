'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import * as React from 'react';

import { useRouter } from 'next/navigation';

import { useSpace } from '~/core/hooks/use-space';
import { useSetToast } from '~/core/hooks/use-toast';
import { useUserIsEditing } from '~/core/hooks/use-user-is-editing';
import { ID } from '~/core/id';
import { writeSource } from '~/core/pages/explainer-store';
import { type MdResult, validateMarkdoc } from '~/core/pages/markdoc/validate';
import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from '~/core/pages/ontology';
import { issuesText } from '~/core/pages/prompt/issues-text';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { useMutate } from '~/core/sync/use-mutate';
import { getRelations, getValues, useRelations, useValues } from '~/core/sync/use-store';
import { useSyncEngine } from '~/core/sync/use-sync-engine';
import { NavUtils } from '~/core/utils/utils';

import { ExplainerPreview } from './explainer-preview';
import './explainer-view.css';
import { IssueList } from './issue-list';
import { useSourceWriter } from './use-source-writer';

type Props = { entityId: string; spaceId: string; variant: 'route' | 'sidePanel' };

/**
 * An Explainer entity's whole page. Browse mode: the rendered page only. Edit mode (route only):
 * source, live preview and validation, full screen. Loaded lazily by `explainer-template.tsx`.
 */
export function ExplainerView({ entityId, spaceId, variant }: Props) {
  const isEditing = useUserIsEditing(spaceId);
  const canEdit = useFeatureFlag('explainerPages');
  const source = useStoredSource(entityId, spaceId);

  // Without the flag, edit mode shows the rendered page: no editor, and never the generic property sheet.
  if (isEditing && canEdit && variant === 'route') {
    return <ExplainerEditor entityId={entityId} spaceId={spaceId} stored={source ?? ''} />;
  }
  const undo = isEditing && !canEdit ? <UndoLocalExplainerType entityId={entityId} /> : null;
  if (!source?.trim()) {
    return (
      <>
        {undo}
        <div className="explainer-empty mx-auto max-w-[640px] px-5 text-center text-body text-grey-04">
          This explainer has no page in this space yet.{canEdit ? ' Turn on edit mode to write one.' : ''}
        </div>
      </>
    );
  }
  return (
    <>
      {undo}
      <div data-explainer={entityId}>
        <ExplainerPreview source={source} />
      </div>
    </>
  );
}

/**
 * An entity typed Explainer only by an unpublished local `Types` relation (added in a type picker)
 * can be turned back. Clearing that row, rather than deleting it, also brings its other pending edits
 * back to review: a deleted row would still mark the entity an Explainer.
 */
function UndoLocalExplainerType({ entityId }: { entityId: string }) {
  const { store } = useSyncEngine();
  const typings = useRelations({
    includeDeleted: true,
    selector: r =>
      ID.equals(r.fromEntity.id, entityId) &&
      ID.equals(r.type.id, SystemIds.TYPES_PROPERTY) &&
      ID.equals(r.toEntity.id, EXPLAINER_TYPE_ID),
  });
  const local = typings.filter(r => r.isLocal && !r.hasBeenPublished && !r.isDeleted);
  if (local.length === 0 || typings.some(r => !r.isLocal)) return null;
  const remove = () => {
    for (const r of local) store.clearLocalChangesByIds({ spaceId: r.spaceId, valueIds: [], relationIds: [r.id] });
  };
  return (
    <div className="mx-auto mb-4 flex max-w-[640px] items-center justify-center gap-3 px-5 text-metadata text-grey-04">
      <span>This entity was made an Explainer in this browser.</span>
      <button
        type="button"
        onClick={remove}
        className="rounded-md border border-grey-02 px-2.5 py-1 text-button text-text hover:bg-grey-01"
      >
        Remove Explainer type
      </button>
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
  const copy = async (write: () => Promise<void>, done: string) => {
    try {
      await write();
      setToast(<>{done}</>);
    } catch {
      setToast(<>Could not copy to the clipboard.</>);
    }
  };
  // The prompt code loads with edit mode, not with the page, so it is usually ready by the click.
  const promptModule = usePromptModule();
  const copyPrompt = () => {
    const make = (m: PromptModule) =>
      m.buildAuthoringPrompt({ spaceId, spaceName: space?.entity?.name ?? null, entityId, source: draft });
    void copy(
      () => writeClipboard(promptModule.loaded ? make(promptModule.loaded) : promptModule.load().then(make)),
      'Prompt copied. Paste it into your AI and add what the page should be about.'
    );
  };
  const copyIssues = () => {
    if (!shown) return;
    const text = issuesText(shown.errors, shown.warnings);
    void copy(() => writeClipboard(text), 'Issues copied. Paste them back to your AI.');
  };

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

type PromptModule = typeof import('~/core/pages/prompt/build-prompt');
const loadPromptModule = () => import('~/core/pages/prompt/build-prompt');

/** Starts loading the prompt code on mount; `loaded` is set once it is in. */
function usePromptModule() {
  const [loaded, setLoaded] = React.useState<PromptModule | null>(null);
  React.useEffect(() => {
    let alive = true;
    void loadPromptModule().then(m => alive && setLoaded(m));
    return () => {
      alive = false;
    };
  }, []);
  return { loaded, load: loadPromptModule };
}

/**
 * Writes text inside the click's user gesture. Text still loading goes through a ClipboardItem promise,
 * which keeps the gesture; browsers without it fall back to writing once the text is ready.
 */
function writeClipboard(text: string | Promise<string>): Promise<void> {
  if (typeof text === 'string') return navigator.clipboard.writeText(text);
  if (typeof ClipboardItem !== 'undefined') {
    const blob = text.then(t => new Blob([t], { type: 'text/plain' }));
    return navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
  }
  return text.then(t => navigator.clipboard.writeText(t));
}
