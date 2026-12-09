'use client';

import * as React from 'react';

import { ID } from '~/core/id';
import { NavUtils } from '~/core/utils/utils';

import { Link as LinkIcon } from '~/design-system/icons/link';

import type { IngestionLink } from '../adapters/source-ingestion-links';
import type { EntityActionCallbacks, EntityLinkRowModel, SourceAddStage } from '../models';
import { publicationFromUrl } from '../ontology';
import { cleanSourceUrl, isSameSourceUrl, parseXPostUrl, sourceHostname } from '../source-add/source-url';
import { AddFormSurface, addFormAnalytics, useAddFormAutoFocus } from './entity-overflow-menu';
import { useUnlistedRows } from './use-pending-adds';

const ADD_SOURCE_SURFACE = addFormAnalytics('Add source').surface;
const ALREADY_LISTED = 'That link is already a source on this page.';

/** One submitted link. `waiting` is for an account: signing in, or a new one being set up. */
export type SourceAddRow = {
  key: string;
  /** The section it was submitted on, which can be reused for the next page without remounting. */
  link: IngestionLink | undefined;
  url: string;
  entityId: string;
  state:
    | { status: 'waiting' }
    | { status: SourceAddStage }
    | { status: 'failed' }
    | { status: 'duplicate'; message: string }
    | { status: 'added'; id: string; spaceId: string | null; name: string };
};

const addedId = ({ state }: SourceAddRow) => (state.status === 'added' ? state.id : null);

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
  link: IngestionLink | undefined
) {
  const [allRows, setRows] = React.useState<readonly SourceAddRow[]>([]);
  // Puts a withdrawn link (a dismissed sign-in) back in the form it was pasted in.
  const [restored, setRestored] = React.useState<{ url: string } | null>(null);

  const listedIds = React.useMemo(() => items.map(item => item.id), [items]);
  const unlisted = useUnlistedRows(allRows, setRows, listedIds, addedId);
  const pageId = link?.targetEntityId;
  const rows = React.useMemo(() => unlisted.filter(row => row.link?.targetEntityId === pageId), [pageId, unlisted]);

  const setState = React.useCallback(
    (key: string, state: SourceAddRow['state']) =>
      setRows(prev => prev.map(row => (row.key === key ? { ...row, state } : row))),
    []
  );
  const dismiss = React.useCallback((key: string) => setRows(prev => prev.filter(row => row.key !== key)), []);

  const run = React.useCallback(
    (row: SourceAddRow) => {
      const { key, url, entityId, link } = row;
      const onAddSource = callbacks?.onAddSource;
      // A fixture page has nothing to publish to.
      if (!onAddSource) {
        return setState(key, { status: 'added', id: entityId, spaceId: null, name: sourceHostname(url) });
      }
      if (!link) return setState(key, { status: 'failed' });
      callbacks?.holdAddDraft?.(() => setRestored({ url }), ADD_SOURCE_SURFACE);
      onAddSource({ url, entityId, link, listedIds }, stage => setState(key, { status: stage })).then(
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
    [callbacks, dismiss, listedIds, setState]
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
      link,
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

  const addedItems = React.useMemo(() => rows.flatMap(row => addedItem(row) ?? []), [rows]);

  return {
    /** Rows with something to say: not yet published, failed, or refused. */
    rows: rows.filter(row => row.state.status !== 'added'),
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

/** The `+` on a Sources section (GEO-3862). Opens for everyone; sign-up is asked for at submit (GEO-3861). */
export function AddSourcePopover({
  label,
  adds,
  triggerClassName,
  analyticsLabel,
}: {
  label: string;
  adds: SourceAdds;
  /** A labelled "+ Add source" trigger with these classes (see `AddFormSurface`). */
  triggerClassName?: string;
  /** The analytics label stem for the trigger, form and buttons (see `addFormAnalytics`). */
  analyticsLabel?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [url, setUrl] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const autoFocus = useAddFormAutoFocus();
  const analytics = addFormAnalytics(label, analyticsLabel);
  const errorId = React.useId();
  const descriptionId = React.useId();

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
      heading={<span className="text-[17px] leading-[22px]">{label}</span>}
      open={open}
      align="end"
      triggerClassName={triggerClassName}
      analyticsLabel={analyticsLabel}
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
        className="flex flex-col gap-4"
      >
        <p id={descriptionId} className="m-0 text-[14px] leading-[20px] text-grey-04">
          Paste an article, post, or video URL to import its details.
        </p>
        <label className="flex h-11 items-center gap-2.5 rounded-lg border border-grey-02 bg-grey-01/40 px-3 transition-colors focus-within:border-grey-03 focus-within:bg-white focus-within:ring-2 focus-within:ring-ctaPrimary/10">
          <span className="sr-only">Source URL</span>
          <span aria-hidden className="shrink-0 text-grey-03">
            <LinkIcon />
          </span>
          <input
            type="text"
            autoFocus={autoFocus}
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={url}
            aria-invalid={error !== null}
            aria-describedby={error ? `${descriptionId} ${errorId}` : descriptionId}
            onChange={event => {
              setUrl(event.target.value);
              setError(null);
            }}
            placeholder="Paste a link…"
            className="h-full min-w-0 flex-1 border-0 bg-transparent text-[15px] text-text placeholder:text-grey-03 focus:outline-hidden md:text-[16px]"
          />
        </label>

        {error && (
          <p id={errorId} role="alert" className="m-0 text-[12.5px] text-red-01">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-divider/60 pt-3 md:sticky md:bottom-0 md:bg-white">
          <button
            type="button"
            onClick={close}
            data-geo-analytics-label={`${analytics.label} cancel`}
            data-geo-analytics-intent="cancel_add"
            className="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-transparent px-3.5 text-[14px] font-medium text-grey-04 transition-colors hover:bg-grey-01 hover:text-text"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!url.trim()}
            data-geo-analytics-label={`${analytics.label} submit`}
            data-geo-analytics-intent="submit_add"
            className="inline-flex h-9 cursor-pointer items-center rounded-lg border-0 bg-text px-4 text-[14px] font-medium text-white transition-colors hover:bg-ctaPrimary disabled:cursor-default disabled:bg-grey-01 disabled:text-grey-03"
          >
            {label}
          </button>
        </div>
      </form>
    </AddFormSurface>
  );
}
