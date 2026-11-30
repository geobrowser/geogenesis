'use client';

import * as React from 'react';

import { ID } from '~/core/id';
import { NavUtils } from '~/core/utils/utils';

import type { EntityActionCallbacks, EntityLinkRowModel, SourceAddStage } from '../models';
import { publicationFromUrl } from '../ontology';
import { cleanSourceUrl, isSameSourceUrl, parseXPostUrl, sourceHostname } from '../source-add/source-url';
import { ADD_FORM_ACTIONS_CLASS, AddFormSurface, addFormAnalytics, useAddFormAutoFocus } from './entity-overflow-menu';

const ADD_SOURCE_SURFACE = addFormAnalytics('Add source').surface;
const ALREADY_LISTED = 'That link is already a source on this page.';

/** One submitted link. `waiting` is for an account: signing in, or a new one being set up. */
export type SourceAddRow = {
  key: string;
  /** The page it was submitted on: the section can be reused for the next page without remounting. */
  pageId: string | undefined;
  url: string;
  entityId: string;
  state:
    | { status: 'waiting' }
    | { status: SourceAddStage }
    | { status: 'failed' }
    | { status: 'duplicate'; message: string }
    | { status: 'added'; id: string; spaceId: string | null; name: string };
};

let nextRowKey = 0;

function addedItem(row: SourceAddRow): EntityLinkRowModel | null {
  if (row.state.status !== 'added') return null;
  const { id, name, spaceId } = row.state;
  const isPost = parseXPostUrl(row.url) !== null;
  return {
    id,
    kind: isPost ? 'post' : 'source',
    kindLabel: isPost ? 'Post' : 'Article',
    mediaType: isPost ? 'tweet' : 'article',
    title: name,
    publisher: publicationFromUrl(row.url),
    externalUrl: row.url,
    href: spaceId ? NavUtils.toEntity(spaceId, id) : undefined,
  };
}

/**
 * The links added through a section's "+": each is a status row until it publishes, then a card, which
 * the section's own takes over from once its list has the source.
 */
export function useSourceAdds(
  items: readonly EntityLinkRowModel[],
  callbacks: EntityActionCallbacks | undefined,
  pageId: string | undefined
) {
  const [allRows, setRows] = React.useState<readonly SourceAddRow[]>([]);
  // Puts a withdrawn link (a dismissed sign-in) back in the form it was pasted in.
  const [restored, setRestored] = React.useState<{ url: string } | null>(null);

  const rows = React.useMemo(() => allRows.filter(row => row.pageId === pageId), [allRows, pageId]);

  const setState = React.useCallback(
    (key: string, state: SourceAddRow['state']) =>
      setRows(prev => prev.map(row => (row.key === key ? { ...row, state } : row))),
    []
  );
  const dismiss = React.useCallback((key: string) => setRows(prev => prev.filter(row => row.key !== key)), []);

  const run = React.useCallback(
    (row: SourceAddRow) => {
      const { key, url, entityId } = row;
      const onAddSource = callbacks?.onAddSource;
      // A fixture page has nothing to publish to.
      if (!onAddSource) {
        return setState(key, { status: 'added', id: entityId, spaceId: null, name: sourceHostname(url) });
      }
      callbacks?.holdAddDraft?.(() => setRestored({ url }), ADD_SOURCE_SURFACE);
      onAddSource({ url, entityId, listedIds: items.map(item => item.id) }, stage =>
        setState(key, { status: stage })
      ).then(
        result => {
          if (result.ok) {
            const name = result.name ?? sourceHostname(url);
            return setState(key, { status: 'added', id: result.id, spaceId: result.spaceId, name });
          }
          if (result.reason === 'withdrawn') return dismiss(key);
          setState(
            key,
            result.reason === 'duplicate' ? { status: 'duplicate', message: result.error } : { status: 'failed' }
          );
        },
        () => setState(key, { status: 'failed' })
      );
    },
    [callbacks, dismiss, items, setState]
  );

  /** Why a link can't be submitted, judged from what is on the page, or null. */
  const refusal = (url: string): string | null => {
    const taken = [
      ...items.map(item => item.externalUrl),
      ...rows.filter(row => row.state.status !== 'duplicate' && row.state.status !== 'failed').map(row => row.url),
    ];
    return taken.some(other => other && isSameSourceUrl(other, url)) ? ALREADY_LISTED : null;
  };

  const submit = (url: string) => {
    const row: SourceAddRow = {
      key: `source-add-${++nextRowKey}`,
      pageId,
      url,
      // The same link again after a failure is a retry of it.
      entityId: rows.find(other => isSameSourceUrl(other.url, url))?.entityId ?? ID.createEntityId(),
      state: { status: 'waiting' },
    };
    setRows(prev => [row, ...prev.filter(other => !isSameSourceUrl(other.url, url))]);
    run(row);
  };

  const retry = (row: SourceAddRow) => {
    setState(row.key, { status: 'waiting' });
    run(row);
  };

  const unlisted = React.useMemo(
    () => rows.filter(({ state }) => state.status !== 'added' || !items.some(item => ID.equals(item.id, state.id))),
    [items, rows]
  );
  // Once listed, a row is gone for good: a later list that leaves it out mustn't bring it back.
  React.useEffect(() => {
    if (unlisted.length === rows.length) return;
    const listed = new Set(rows.filter(row => !unlisted.includes(row)).map(row => row.key));
    setRows(prev => prev.filter(row => !listed.has(row.key)));
  }, [rows, unlisted]);
  const addedItems = React.useMemo(() => unlisted.flatMap(row => addedItem(row) ?? []), [unlisted]);

  return {
    /** Rows with something to say: not yet published, failed, or refused. */
    rows: unlisted.filter(row => row.state.status !== 'added'),
    /** Published, and not in the section's own list yet. */
    addedItems,
    restored,
    clearRestored: () => setRestored(null),
    refusal,
    submit,
    retry,
    dismiss,
  };
}

export type SourceAdds = ReturnType<typeof useSourceAdds>;

const PROGRESS_TEXT: Record<'waiting' | SourceAddStage, string> = {
  waiting: 'Waiting for your account…',
  fetching: 'Getting link details…',
  publishing: 'Publishing…',
};

const ROW_BUTTON =
  'inline-flex h-8 shrink-0 cursor-pointer items-center border-0 bg-transparent px-1 text-[13px] font-medium';

/** The links on their way into the section, above its list. */
export function SourceAddRows({ adds }: { adds: SourceAdds }) {
  // Always mounted, so a screen reader hears a row's text as it changes.
  return (
    <ul aria-live="polite" aria-label="Sources being added" className="m-0 list-none p-0 empty:hidden">
      {adds.rows.map(row => {
        const { state } = row;
        const failed = state.status === 'failed';
        const settled = failed || state.status === 'duplicate';
        const text =
          state.status === 'duplicate'
            ? state.message
            : state.status === 'failed'
              ? "This source couldn't be added."
              : state.status === 'added'
                ? ''
                : PROGRESS_TEXT[state.status];
        return (
          <li
            key={row.key}
            data-testid="source-add-row"
            data-status={state.status}
            className="flex items-center gap-3 border-t border-divider/80 py-2"
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-[14px] leading-[20px] text-text" title={row.url}>
                {row.url.replace(/^https?:\/\/(www\.)?/, '')}
              </span>
              <span className={`text-[13px] leading-[18px] ${failed ? 'text-red-01' : 'text-grey-04'}`}>{text}</span>
            </div>
            {failed && (
              <button
                type="button"
                data-geo-analytics-label="Template add source retry"
                data-geo-analytics-intent="retry_add"
                onClick={() => adds.retry(row)}
                className={`${ROW_BUTTON} text-ctaPrimary hover:text-ctaHover`}
              >
                Retry
              </button>
            )}
            {settled && (
              <button
                type="button"
                data-geo-analytics-label="Template add source dismiss"
                data-geo-analytics-intent="dismiss_add"
                onClick={() => adds.dismiss(row.key)}
                className={`${ROW_BUTTON} text-grey-04 hover:text-text`}
              >
                Dismiss
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The `+` on a Sources section (GEO-3862): paste a link and it is published as a source of the page,
 * with no review step. Opens for everyone; a signed-out viewer is asked to sign up at submit, and a
 * dismissed sign-in puts the link back (GEO-3861), both through the publish every template add shares.
 */
export function AddSourcePopover({ label, adds }: { label: string; adds: SourceAdds }) {
  const [open, setOpen] = React.useState(false);
  const [url, setUrl] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const autoFocus = useAddFormAutoFocus();
  const analytics = addFormAnalytics(label);
  const errorId = React.useId();

  const { restored, clearRestored } = adds;
  React.useEffect(() => {
    if (!restored) return;
    setUrl(restored.url);
    setError(null);
    setOpen(true);
    clearRestored();
  }, [clearRestored, restored]);

  const reset = () => {
    setUrl('');
    setError(null);
  };
  const close = () => {
    setOpen(false);
    reset();
  };

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const clean = cleanSourceUrl(url);
    const refused = clean ? adds.refusal(clean) : 'Paste a link to a web page.';
    if (!clean || refused) return setError(refused);
    adds.submit(clean);
    close();
  };

  return (
    <AddFormSurface
      label={label}
      open={open}
      align="end"
      onClose={close}
      onOpenChange={next => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <form
        onSubmit={onSubmit}
        noValidate
        data-geo-analytics-label={analytics.label}
        data-geo-analytics-intent="submit_add"
        className="flex flex-col gap-2.5"
      >
        <label className="flex flex-col gap-1">
          <span className="text-[12.5px] font-medium text-grey-04">Link</span>
          <input
            type="text"
            autoFocus={autoFocus}
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={url}
            aria-invalid={error !== null}
            aria-describedby={error ? errorId : undefined}
            onChange={event => {
              setUrl(event.target.value);
              setError(null);
            }}
            placeholder="Paste a link to an article, post or video"
            className="h-9 w-full rounded-lg border border-grey-02 bg-white px-3 text-[13.5px] text-text placeholder:text-grey-03 focus:border-text focus:outline-hidden md:text-[16px]"
          />
        </label>

        {error && (
          <p id={errorId} role="alert" className="m-0 text-[12.5px] text-red-01">
            {error}
          </p>
        )}

        <div className={ADD_FORM_ACTIONS_CLASS}>
          <button
            type="button"
            onClick={close}
            data-geo-analytics-label={`${analytics.label} cancel`}
            data-geo-analytics-intent="cancel_add"
            className="inline-flex h-8 cursor-pointer items-center rounded-full border border-grey-02 bg-white px-3.5 text-[13px] font-medium text-text hover:border-text"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!url.trim()}
            data-geo-analytics-label={`${analytics.label} submit`}
            data-geo-analytics-intent="submit_add"
            className="inline-flex h-8 cursor-pointer items-center rounded-full border border-text bg-text px-3.5 text-[13px] font-medium text-white disabled:opacity-40"
          >
            {label}
          </button>
        </div>
      </form>
    </AddFormSurface>
  );
}
