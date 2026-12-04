'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import * as React from 'react';

import { useRouter } from 'next/navigation';

import { useSpace } from '~/core/hooks/use-space';
import { useSetToast } from '~/core/hooks/use-toast';
import { useUserIsEditing } from '~/core/hooks/use-user-is-editing';
import { ID } from '~/core/id';
import { writeName, writeSource } from '~/core/pages/explainer-store';
import { frontMatterTitle } from '~/core/pages/front-matter';
import { type MdResult, validateMarkdoc } from '~/core/pages/markdoc/validate';
import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from '~/core/pages/ontology';
import { issuesText } from '~/core/pages/prompt/issues-text';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { useMutate } from '~/core/sync/use-mutate';
import { getRelations, getValues, useRelations, useValues } from '~/core/sync/use-store';
import { useSyncEngine } from '~/core/sync/use-sync-engine';
import { NavUtils } from '~/core/utils/utils';

import { ExplainerPreview } from './explainer-preview';
import { ExplainerProperties } from './explainer-properties';
import './explainer-view.css';
import { IssueList } from './issue-list';
import { useSourceWriter } from './use-source-writer';

type Props = { entityId: string; spaceId: string; variant: 'route' | 'sidePanel' };

/**
 * An Explainer entity's whole page. Browse mode: the rendered page only. Edit mode: on the route, Page
 * (source, live preview and validation) or Properties (the entity's fields); in the side panel,
 * Properties only. Loaded lazily by `explainer-template.tsx`.
 */
export function ExplainerView({ entityId, spaceId, variant }: Props) {
  const isEditing = useUserIsEditing(spaceId);
  const canEdit = useFeatureFlag('explainerPages');
  const source = useStoredSource(entityId, spaceId);

  // Without the flag, edit mode shows the rendered page: no editor, and never the generic property sheet.
  // The side panel has no room for the page editor: it edits the entity and links to the route.
  if (isEditing && canEdit) {
    if (variant === 'sidePanel') return <ExplainerProperties entityId={entityId} spaceId={spaceId} />;
    return <ExplainerEditView entityId={entityId} spaceId={spaceId} stored={source ?? ''} />;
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
      {/* bottom room so the last block clears the app's floating assistant button */}
      <div data-explainer={entityId} className="pb-24">
        <ExplainerPreview source={source} />
      </div>
    </>
  );
}

/**
 * Undoes an Explainer type that exists only as an unpublished local `Types` row. The row is cleared,
 * not deleted: a deleted row still marks the entity an Explainer and hides its pending edits.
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

export type EditTab = 'page' | 'properties';

export const EDIT_TAB_PARAM = 'explainer';
const EDIT_TAB_KEY = 'explainer-edit-tab';

/** Page or Properties: from `?explainer=properties`, else this session's last choice, else Page. */
export function useEditTab(): [EditTab, (tab: EditTab) => void] {
  const [tab, setTabState] = React.useState<EditTab>(() => {
    const param = new URLSearchParams(window.location.search).get(EDIT_TAB_PARAM);
    if (param === 'page' || param === 'properties') return param;
    try {
      return window.sessionStorage.getItem(EDIT_TAB_KEY) === 'properties' ? 'properties' : 'page';
    } catch {
      return 'page';
    }
  });
  const setTab = React.useCallback((next: EditTab) => {
    setTabState(next);
    try {
      window.sessionStorage.setItem(EDIT_TAB_KEY, next);
    } catch {
      // Storage off: the choice lasts until the page unmounts.
    }
    const url = new URL(window.location.href);
    if (next === 'properties') url.searchParams.set(EDIT_TAB_PARAM, next);
    else url.searchParams.delete(EDIT_TAB_PARAM);
    window.history.replaceState(window.history.state, '', url);
  }, []);
  return [tab, setTab];
}

function ExplainerEditView({ entityId, spaceId, stored }: { entityId: string; spaceId: string; stored: string }) {
  const [tab, setTab] = useEditTab();
  return (
    <>
      <div className="explainer-edit-bar flex flex-wrap items-center gap-3 border-t border-divider px-4">
        <div role="tablist" aria-label="Explainer editor" className="flex rounded-md border border-grey-02 p-0.5">
          {(['page', 'properties'] as const).map(t => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={
                tab === t
                  ? 'rounded bg-text px-2.5 py-0.5 text-button text-white'
                  : 'rounded px-2.5 py-0.5 text-button text-grey-04 hover:text-text'
              }
            >
              {t === 'page' ? 'Page' : 'Properties'}
            </button>
          ))}
        </div>
        <TitleNameNote entityId={entityId} spaceId={spaceId} source={stored} />
      </div>
      {tab === 'page' ? (
        <ExplainerEditor entityId={entityId} spaceId={spaceId} stored={stored} />
      ) : (
        <div className="border-t border-divider">
          <ExplainerProperties entityId={entityId} spaceId={spaceId} onOpenPage={() => setTab('page')} />
        </div>
      )}
    </>
  );
}

/**
 * The front matter title owns the name and edits on either side keep them equal. They can still
 * differ (a name changed elsewhere, a multi-line title): say so and let the author pick, never guess.
 */
function TitleNameNote({ entityId, spaceId, source }: { entityId: string; spaceId: string; source: string }) {
  const { storage } = useMutate();
  const setToast = useSetToast();
  const names = useValues({
    selector: v =>
      ID.equals(v.entity.id, entityId) &&
      ID.equals(v.spaceId, spaceId) &&
      ID.equals(v.property.id, SystemIds.NAME_PROPERTY),
  });
  const name = names[0]?.value?.trim() ?? '';
  const title = frontMatterTitle(source);
  if (!title || !name || title === name) return null;
  const nameToTitle = () => {
    if (!writeName(storage, entityId, spaceId, name)) {
      setToast(<>The title spans several lines. Edit it in the page source.</>);
    }
  };
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 text-metadata text-grey-04">
      <span className="min-w-0 truncate" data-testid="title-name-note">
        The page title is “{title}” but the name is “{name}”.
      </span>
      <button
        type="button"
        onClick={() => storage.entities.name.set(entityId, spaceId, title)}
        className="text-text underline"
      >
        Use title as name
      </button>
      <button type="button" onClick={nameToTitle} className="text-text underline">
        Use name as title
      </button>
    </div>
  );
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
        <ExplainerPreview source={draft} draft />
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
