'use client';

import * as React from 'react';

import Link from 'next/link';

import { LobbyDialogFrame } from '~/core/debates/lobbies/open-lobby-dialog';
import { HUB_ICON_BUTTON_CLASS_NAME } from '~/core/debates/matchmaking/hub-pill-button';
import { useSetToast } from '~/core/hooks/use-toast';
import { deleteCallErrorMessage, useDeleteSpaceCall } from '~/core/space-calls/series/delete-call';
import { isSeriesOfAnotherSpace, useDeleteCallSeries } from '~/core/space-calls/series/delete-series';
import { callDateLabel, callTimeLabel } from '~/core/space-calls/series/format';

import { DIALOG_ACTION_BUTTON_CLASS_NAME, DIALOG_SECONDARY_ACTION_BUTTON_CLASS_NAME } from '~/design-system/button';
import { Context } from '~/design-system/icons/context';
import { Menu, MenuItem } from '~/design-system/menu';
import { Text } from '~/design-system/text';

export const DELETE_CALL_COPY = {
  menu: 'Manage call',
  deleteCall: 'Delete this call',
  deleteSeries: 'Delete the series',
  callTitle: (name: string) => `Delete ${name}?`,
  callBody: (when: string) => `Only the call on ${when} is deleted. Nobody can join it, and no reminder is sent.`,
  callKept: 'The rest of the series is kept. This can’t be undone.',
  oneOffDelete: 'Delete this call',
  oneOffDeleteBody: 'Delete this call: its schedule is removed too. Past calls and recordings stay.',
  oneOffCancel: 'Cancel it, keep the schedule',
  oneOffCancelBody: 'Cancel it, keep the schedule: its page and schedule stay, and you can move it to another date.',
  seriesTitle: (name: string) => `Delete the ${name} series?`,
  seriesBody: 'Every upcoming call in this series is deleted. A call that is live now goes on.',
  seriesKept: 'Past calls and their recordings are kept.',
  confirmCall: 'Delete call',
  confirmSeries: 'Delete series',
  deleting: 'Deleting…',
  keep: 'Keep it',
  callDeleted: 'Call deleted.',
  seriesDeleted: 'Series deleted. Past calls and recordings are kept.',
  seriesFailed: 'Could not delete it. Try again.',
  elsewhereTitle: 'Series deleted',
  elsewhere:
    'The series was deleted, but its calls couldn’t be updated here. They may take a few minutes to disappear.',
  pendingTitle: 'Deletion proposed',
  pending: 'Nothing has changed yet. The calls go on until the proposal passes.',
  unknownTitle: 'Deletion submitted',
  unknown: 'We couldn’t confirm that it passed. The calls go on until it does. Check Governance.',
  governance: 'Open Governance',
  close: 'Close',
} as const;

/** One upcoming call, and the series that scheduled it, as its editor may delete them. */
export type ManagedCall = {
  spaceId: string;
  callId: string;
  name: string;
  startsAt: string;
  seriesId: string | null;
  seriesName: string | null;
  oneOff: boolean;
};

export type DeleteTarget = { call: ManagedCall; what: 'call' | 'series' };

/** An editor's menu on an upcoming call. A one-off has one item; its dialog offers both deletes. */
export function CallManageMenu({ call, onPick }: { call: ManagedCall; onPick: (target: DeleteTarget) => void }) {
  const [open, setOpen] = React.useState(false);
  const pick = (what: DeleteTarget['what']) => {
    setOpen(false);
    onPick({ call, what });
  };
  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      asChild
      align="end"
      className="max-w-[220px]"
      trigger={
        <button
          type="button"
          aria-label={`${DELETE_CALL_COPY.menu}: ${call.name}`}
          data-geo-analytics-label="Call manage menu"
          className={HUB_ICON_BUTTON_CLASS_NAME}
        >
          <Context />
        </button>
      }
    >
      <MenuItem onClick={() => pick('call')}>{DELETE_CALL_COPY.deleteCall}</MenuItem>
      {call.seriesId && !call.oneOff ? (
        <MenuItem onClick={() => pick('series')}>{DELETE_CALL_COPY.deleteSeries}</MenuItem>
      ) : null}
    </Menu>
  );
}

/**
 * Confirms a delete (GEO-3885) and stays up to say when a series' deletion is only proposed. Kept by
 * the page, not the row, as the row goes with the delete.
 */
export function DeleteCallDialog({
  target: { call, what },
  onClose,
  onDeleted,
}: {
  target: DeleteTarget;
  onClose: () => void;
  /** After a delete that took effect, even if this has unmounted since. */
  onDeleted?: () => void;
}) {
  const titleId = React.useId();
  const setToast = useSetToast();
  const deleteCall = useDeleteSpaceCall(call.spaceId);
  const deleteSeries = useDeleteCallSeries(call.spaceId);
  const busy = deleteCall.isPending || deleteSeries.isPending;
  const outcome = deleteSeries.data;
  const oneOffSeriesId = what === 'call' && call.oneOff ? call.seriesId : null;
  const when = [callDateLabel(call.startsAt), callTimeLabel(call.startsAt, null)].filter(Boolean).join(', ');
  const seriesName = call.seriesName ?? call.name;

  const done = (message: string) => {
    setToast(<span>{message}</span>);
    onClose();
    onDeleted?.();
  };

  // Promises, not mutate callbacks: the page can unmount this before the delete settles.
  const runCall = () => {
    deleteSeries.reset();
    deleteCall.mutateAsync(call.callId).then(
      () => done(DELETE_CALL_COPY.callDeleted),
      () => undefined
    );
  };

  const runSeries = (seriesId: string) => {
    deleteCall.reset();
    deleteSeries.mutateAsync({ seriesId, name: seriesName }).then(
      result => {
        if (result === 'executed') {
          done(call.oneOff ? DELETE_CALL_COPY.callDeleted : DELETE_CALL_COPY.seriesDeleted);
        }
      },
      () => undefined
    );
  };

  const close = () => {
    if (!busy) onClose();
  };

  if (outcome === 'pending' || outcome === 'unknown') {
    return (
      <LobbyDialogFrame titleId={titleId} onClose={onClose}>
        <DialogText
          titleId={titleId}
          title={outcome === 'pending' ? DELETE_CALL_COPY.pendingTitle : DELETE_CALL_COPY.unknownTitle}
          lines={[outcome === 'pending' ? DELETE_CALL_COPY.pending : DELETE_CALL_COPY.unknown]}
        />
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onClose} className={DIALOG_SECONDARY_ACTION_BUTTON_CLASS_NAME}>
            {DELETE_CALL_COPY.close}
          </button>
          <Link href={`/space/${call.spaceId}/governance`} className={DIALOG_ACTION_BUTTON_CLASS_NAME}>
            {DELETE_CALL_COPY.governance}
          </Link>
        </div>
      </LobbyDialogFrame>
    );
  }

  // The deletion has executed: there is nothing to try again.
  if (deleteSeries.isError && isSeriesOfAnotherSpace(deleteSeries.error)) {
    return (
      <LobbyDialogFrame titleId={titleId} onClose={onClose}>
        <DialogText titleId={titleId} title={DELETE_CALL_COPY.elsewhereTitle} lines={[DELETE_CALL_COPY.elsewhere]} />
        <button type="button" onClick={onClose} className={DIALOG_ACTION_BUTTON_CLASS_NAME}>
          {DELETE_CALL_COPY.close}
        </button>
      </LobbyDialogFrame>
    );
  }

  const error = deleteCall.isError
    ? deleteCallErrorMessage(deleteCall.error)
    : deleteSeries.isError
      ? DELETE_CALL_COPY.seriesFailed
      : null;

  return (
    <LobbyDialogFrame titleId={titleId} onClose={close}>
      {what === 'series' ? (
        <DialogText
          titleId={titleId}
          title={DELETE_CALL_COPY.seriesTitle(seriesName)}
          lines={[DELETE_CALL_COPY.seriesBody, DELETE_CALL_COPY.seriesKept]}
        />
      ) : (
        <DialogText
          titleId={titleId}
          title={DELETE_CALL_COPY.callTitle(call.name)}
          lines={
            oneOffSeriesId
              ? [DELETE_CALL_COPY.oneOffDeleteBody, DELETE_CALL_COPY.oneOffCancelBody]
              : [DELETE_CALL_COPY.callBody(when), DELETE_CALL_COPY.callKept]
          }
        />
      )}
      {error ? (
        <div role="alert">
          <Text as="p" variant="footnote" color="red-01">
            {error}
          </Text>
        </div>
      ) : null}
      <div className="grid gap-2">
        {what === 'series' && call.seriesId ? (
          <ConfirmButton pending={deleteSeries.isPending} disabled={busy} onClick={() => runSeries(call.seriesId!)}>
            {DELETE_CALL_COPY.confirmSeries}
          </ConfirmButton>
        ) : oneOffSeriesId ? (
          <>
            <ConfirmButton pending={deleteSeries.isPending} disabled={busy} onClick={() => runSeries(oneOffSeriesId)}>
              {DELETE_CALL_COPY.oneOffDelete}
            </ConfirmButton>
            <button
              type="button"
              disabled={busy}
              onClick={runCall}
              className={DIALOG_SECONDARY_ACTION_BUTTON_CLASS_NAME}
            >
              {deleteCall.isPending ? DELETE_CALL_COPY.deleting : DELETE_CALL_COPY.oneOffCancel}
            </button>
          </>
        ) : (
          <ConfirmButton pending={deleteCall.isPending} disabled={busy} onClick={runCall}>
            {DELETE_CALL_COPY.confirmCall}
          </ConfirmButton>
        )}
        <button type="button" disabled={busy} onClick={close} className={DIALOG_SECONDARY_ACTION_BUTTON_CLASS_NAME}>
          {DELETE_CALL_COPY.keep}
        </button>
      </div>
    </LobbyDialogFrame>
  );
}

function DialogText({ titleId, title, lines }: { titleId: string; title: string; lines: string[] }) {
  return (
    <div className="grid gap-2">
      <h2 id={titleId} className="wrap-anywhere">
        <Text as="span" variant="smallTitle">
          {title}
        </Text>
      </h2>
      {lines.map(line => (
        <Text key={line} as="p" variant="metadata" color="grey-04">
          {line}
        </Text>
      ))}
    </div>
  );
}

function ConfirmButton({
  pending,
  disabled,
  onClick,
  children,
}: {
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      aria-busy={pending || undefined}
      onClick={onClick}
      className={DIALOG_ACTION_BUTTON_CLASS_NAME}
    >
      {pending ? DELETE_CALL_COPY.deleting : children}
    </button>
  );
}
