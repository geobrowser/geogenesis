'use client';

import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { useQuery } from '@tanstack/react-query';

import * as React from 'react';

import { formatInTimeZone } from 'date-fns-tz';
import { Effect } from 'effect';
import { useRouter } from 'next/navigation';
import Textarea from 'react-textarea-autosize';

import { parseAgendaText } from '~/core/community-calls/agenda';
import { reconcileAutoPublish } from '~/core/community-calls/api';
import { buildCreateCallOps, buildUpdateCallOps } from '~/core/community-calls/call-ops';
import { CALL_SCHEMA } from '~/core/community-calls/constants';
import { notifyScheduleChange } from '~/core/community-calls/notify-schedule-change';
import {
  type ScheduleFields,
  editedSchedule,
  repeatFromSchedule,
  ruleFromRepeat,
  storedScheduleFields,
} from '~/core/community-calls/schedule-form';
import { useCommunityCallIdentityToken } from '~/core/community-calls/use-identity-token';
import { useAccessControl } from '~/core/hooks/use-access-control';
import { usePublish } from '~/core/hooks/use-publish';
import { useToast } from '~/core/hooks/use-toast';
import { ID } from '~/core/id';
import { getRelationsByFromEntityId } from '~/core/io/queries';
import { spaceCallsTabPath } from '~/core/space-calls/routes';
import { useAfterSeriesPublish } from '~/core/space-calls/series/after-publish';
import { renderMarkdownDocument } from '~/core/state/editor/markdown-render';
import { useFeatureFlag } from '~/core/state/feature-flags';
import {
  formatSchedule,
  parseSchedule,
  serializeSchedule,
  tzAbbreviation,
  validateSchedule,
} from '~/core/utils/schedule';

import { Button } from '~/design-system/button';
import { Select } from '~/design-system/select';

import { GeoPublisherNotice } from '~/partials/space-calls/geo-publisher-notice';

const REPEAT_OPTIONS = [
  { value: 'none', label: 'No repeat' },
  { value: 'DAILY', label: 'Daily' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'BIWEEKLY', label: 'Bi-weekly' },
  { value: 'MONTHLY', label: 'Monthly' },
];

/** "Auto publish ahead" with community calls on, where it sets how many calls Upcoming lists. */
export const UPCOMING_COUNT_COPY = {
  label: 'Upcoming calls shown',
  help: 'How many upcoming calls of this series the Calls tab shows, up to 5. Leave it blank or 0 for the default list.',
  placeholder: 'Default',
} as const;

const fieldClass = 'rounded-md border border-grey-02 px-3 py-2 text-metadata';

/** `YYYY-MM-DD` for "today" in `tz`, used as the `<input type="date">` floor on new calls —
 *  the organizer's local calendar date, not UTC's (which can be a day off near midnight). */
function todayDateInput(tz: string): string {
  return formatInTimeZone(new Date(), tz, 'yyyy-MM-dd');
}

export type CallFormInitial = {
  name: string;
  description: string;
  schedule: string;
  autoPublishAhead: number;
};

type Props =
  { mode: 'create'; spaceId: string } | { mode: 'edit'; spaceId: string; callId: string; initial: CallFormInitial };

/** Author or edit a CommunityCall GRC-20 entity on-chain (dedicated form). */
export function CallForm(props: Props) {
  const router = useRouter();
  const { makeProposal } = usePublish();
  const { getToken } = useCommunityCallIdentityToken();
  const [, setToast] = useToast();
  const { spaceId } = props;
  const initial = props.mode === 'edit' ? props.initial : null;
  const editCallId = props.mode === 'edit' ? props.callId : null;
  const parsedInitial = React.useMemo(() => (initial ? parseSchedule(initial.schedule) : null), [initial]);
  // Relation objects only — the block text itself is already in `initial.description`, so
  // there's no need to fetch each TEXT_BLOCK entity's content just to tombstone them on save.
  const { data: existingBlockRelations = [] } = useQuery({
    queryKey: ['community-call-description-blocks', spaceId, editCallId],
    queryFn: () =>
      Effect.runPromise(getRelationsByFromEntityId(editCallId!, SystemIds.BLOCKS, spaceId)).catch(() => []),
    enabled: Boolean(editCallId),
  });
  // A new schedule, or one replacing a blank, carries the organizer's own zone.
  const browserTimezone = React.useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  // An edit keeps the stored schedule's zone (UTC for a legacy one); a schedule the fields cannot
  // hold is shown read-only and saved unchanged.
  const storedSchedule = initial?.schedule.trim() ? initial.schedule : null;
  const storedFields = React.useMemo(
    () => (storedSchedule ? storedScheduleFields(storedSchedule) : null),
    [storedSchedule]
  );
  const scheduleLocked = storedSchedule !== null && storedFields === null;
  const scheduleZone = storedSchedule ? (storedFields?.timezone ?? 'UTC') : browserTimezone;
  const zoneLabel = React.useMemo(() => tzAbbreviation(scheduleZone, Date.now()), [scheduleZone]);

  const [name, setName] = React.useState(initial?.name ?? '');
  const [description, setDescription] = React.useState(initial?.description ?? '');
  const [fields, setFields] = React.useState<ScheduleFields>(() => ({
    startDate: parsedInitial?.startDate ?? '',
    startTime: parsedInitial?.startTime ?? '09:00',
    endTime: parsedInitial?.endTime ?? '',
    repeat: parsedInitial ? repeatFromSchedule(parsedInitial.freq, parsedInitial.interval) : 'none',
  }));
  const [autoPublishAhead, setAutoPublishAhead] = React.useState(initial?.autoPublishAhead ?? 0);
  const [submitting, setSubmitting] = React.useState(false);

  const configured = Boolean(CALL_SCHEMA.COMMUNITY_CALL_TYPE && CALL_SCHEMA.MEETING_TIME_PROPERTY);

  // Nothing gated this form before — not the page, not a layout, not the form. Anyone who
  // could reach the URL got a fully editable form with a live Save button, and only found
  // out they had no rights when the write reverted on chain: `InvalidFromSpace()`
  // (`0x196f9913`), surfaced as "Something went wrong" over a wall of raw
  // `zd_sponsorUserOperation` calldata. That is after the edit has already been published to
  // IPFS, so the wasted round trip is real and the error is unreadable.
  const { isEditor, isLoading: accessLoading } = useAccessControl(spaceId);
  // With community calls on, the form returns to the Calls tab and says where the call landed (GEO-3420).
  const spaceCalls = useFeatureFlag('spaceCalls');
  const backHref = spaceCalls ? spaceCallsTabPath(spaceId) : `/space/${spaceId}/community`;

  const afterSeriesPublish = useAfterSeriesPublish(spaceId);

  /** The Calls tab once the publish confirms; the proposal may still be waiting on governance. */
  const doneHref = async (seriesId: string, proposalId: string | undefined, schedule: string) =>
    spaceCalls && proposalId ? afterSeriesPublish({ seriesId, proposalId, schedule, autoPublishAhead }) : backHref;

  const buildSchedule = () => {
    if (storedSchedule) return editedSchedule(storedSchedule, fields);
    const { repeat, ...times } = fields;
    return serializeSchedule({ ...times, ...ruleFromRepeat(repeat), byDay: [], timezone: browserTimezone });
  };

  const onSubmit = async () => {
    if (!name.trim()) return setToast(<>Add a call name.</>);

    const schedule = buildSchedule();
    // An untouched schedule is saved as stored, even one this validator would not accept.
    const validation =
      schedule === storedSchedule
        ? { valid: true, errors: [] }
        : validateSchedule(schedule, { requireFutureStart: props.mode === 'create' });
    if (!validation.valid) return setToast(<>{validation.errors[0]}</>);

    setSubmitting(true);
    // Named up front, so the chain can be asked afterwards whether it executed.
    const proposalId = spaceCalls ? ID.createEntityId() : undefined;

    if (props.mode === 'edit') {
      const { callId } = props;
      const { values, relations } = buildUpdateCallOps({
        entityId: callId,
        spaceId,
        name,
        description,
        schedule,
        autoPublishAhead,
        existingBlockRelations,
      });

      await makeProposal({
        values,
        relations,
        spaceId,
        name: `Update ${name}`,
        proposalId,
        onSuccess: async () => {
          // Resend the calendar invites, but not from here: curator-backend reads the new time
          // back out of the indexer, and `onSuccess` only means the user operation was
          // confirmed on chain. Notifying in that window mails the *old* time with a bumped
          // SEQUENCE, which is worse than not notifying at all (GEO-2817). `notifyScheduleChange`
          // waits for the indexer first, so it is detached rather than awaited — an editor
          // should not sit on this form for the length of an indexing round trip. The toast is
          // a global atom, so it still reaches them after `router.push` below.
          void notifyScheduleChange({
            spaceId,
            callId,
            next: schedule,
            previous: initial?.schedule ?? '',
            getToken,
          }).then(result => {
            if (result.status === 'notified') return;
            // Say so. Swallowing this is how "the calendar just never updates" became
            // indistinguishable from "there was nobody to tell".
            setToast(<>Call saved, but subscribers weren’t sent the new time.</>);
          });

          if (autoPublishAhead > 0) {
            const token = await getToken();
            if (token) await reconcileAutoPublish({ spaceId, callId }, token).catch(() => {});
          }
          router.push(await doneHref(callId, proposalId, schedule));
        },
        onError: () => setSubmitting(false),
      });
      return;
    }

    const { entityId, values, relations } = buildCreateCallOps({
      spaceId,
      name,
      description,
      schedule,
      autoPublishAhead,
    });

    await makeProposal({
      values,
      relations,
      spaceId,
      name: `Schedule ${name}`,
      proposalId,
      onSuccess: async () => {
        if (autoPublishAhead > 0) {
          const token = await getToken();
          if (token) await reconcileAutoPublish({ spaceId, callId: entityId }, token).catch(() => {});
        }
        router.push(await doneHref(entityId, proposalId, schedule));
      },
      onError: () => setSubmitting(false),
    });
  };

  // Access resolves after hydration, so render nothing rather than flashing either the form
  // or the refusal at someone who turns out to be the opposite.
  if (accessLoading) return null;

  if (!isEditor) {
    return (
      <div className="mx-auto flex max-w-[820px] flex-col gap-4 px-4 py-8">
        <h1 className="text-mainPage">Only editors can schedule calls</h1>
        <p className="text-metadata text-grey-04">
          You need edit access to this space to {props.mode === 'edit' ? 'change this call' : 'schedule a call'}.
        </p>
        <div className="flex justify-start">
          <Button variant="secondary" onClick={() => router.push(backHref)}>
            {spaceCalls ? 'Back to calls' : 'Back to community'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[820px] flex-col gap-4 px-4 py-8">
      <div className="h-[120px] w-full rounded-lg bg-grey-01" />

      {spaceCalls ? <GeoPublisherNotice spaceId={spaceId} viewerIsEditor={isEditor} /> : null}

      <input
        value={name}
        onChange={e => setName(e.target.value)}
        placeholder="Community call name"
        className="text-mainPage outline-none placeholder:text-grey-03"
      />
      <div className="flex items-center gap-2">
        <span className="w-fit rounded bg-grey-01 px-2 py-1 text-metadata text-grey-04">Community call</span>
        <span className="text-metadata text-grey-03">+ type</span>
      </div>

      <DescriptionEditor description={description} onChange={setDescription} />

      <div className="flex flex-col gap-4 rounded-lg border border-grey-02 p-4">
        <h3 className="text-smallTitle">Meeting Time</h3>

        {scheduleLocked ? (
          <div className="flex flex-col gap-1" data-testid="call-form-schedule-locked">
            <span className="text-metadata text-text">{formatSchedule(storedSchedule ?? '')}</span>
            <span className="text-footnote text-grey-04">
              This schedule uses rules this form can’t edit, so it is kept as it is.
            </span>
          </div>
        ) : (
          <MeetingTimeFields
            fields={fields}
            onChange={setFields}
            zoneLabel={zoneLabel}
            minDate={props.mode === 'create' ? todayDateInput(browserTimezone) : undefined}
          />
        )}

        {spaceCalls ? (
          <Field label={UPCOMING_COUNT_COPY.label} chip="123">
            <input
              type="number"
              min={0}
              max={5}
              step={1}
              aria-label={UPCOMING_COUNT_COPY.label}
              aria-describedby="call-form-upcoming-count-help"
              value={autoPublishAhead || ''}
              onChange={e => setAutoPublishAhead(Math.trunc(Math.max(0, Math.min(5, Number(e.target.value)))))}
              className={fieldClass}
              placeholder={UPCOMING_COUNT_COPY.placeholder}
            />
            <span id="call-form-upcoming-count-help" className="text-footnote text-grey-04">
              {UPCOMING_COUNT_COPY.help}
            </span>
          </Field>
        ) : (
          <Field label="Auto publish ahead" chip="123">
            <input
              type="number"
              min={0}
              max={5}
              value={autoPublishAhead}
              onChange={e => setAutoPublishAhead(Math.max(0, Math.min(5, Number(e.target.value))))}
              className={fieldClass}
              placeholder="Add value…"
            />
          </Field>
        )}
      </div>

      {!configured && (
        <p className="text-metadata text-red-01">
          Scheduling is disabled until the curator CommunityCall schema IDs are configured
          (NEXT_PUBLIC_COMMUNITY_CALL_*).
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={() => router.push(backHref)}>
          Cancel
        </Button>
        <Button variant="primary" disabled={submitting || !configured} onClick={onSubmit}>
          {submitting ? 'Publishing…' : props.mode === 'edit' ? 'Save changes' : 'Schedule call'}
        </Button>
      </div>
    </div>
  );
}

function MeetingTimeFields({
  fields,
  onChange,
  zoneLabel,
  minDate,
}: {
  fields: ScheduleFields;
  onChange: (next: ScheduleFields) => void;
  zoneLabel: string;
  minDate: string | undefined;
}) {
  const set = (key: keyof ScheduleFields) => (value: string) => onChange({ ...fields, [key]: value });
  return (
    <>
      <Field label="Start date" chip="Ab">
        <input
          type="date"
          value={fields.startDate}
          onChange={e => set('startDate')(e.target.value)}
          min={minDate}
          className={fieldClass}
        />
      </Field>

      <div className="flex gap-3">
        <Field label={`Start time (${zoneLabel})`} className="flex-1">
          <input
            type="time"
            value={fields.startTime}
            onChange={e => set('startTime')(e.target.value)}
            className={fieldClass}
          />
        </Field>
        <Field label={`End time (${zoneLabel})`} className="flex-1">
          <input
            type="time"
            value={fields.endTime}
            onChange={e => set('endTime')(e.target.value)}
            className={fieldClass}
          />
        </Field>
      </div>

      <Field label="Repeat">
        <Select value={fields.repeat} onChange={set('repeat')} options={REPEAT_OPTIONS} />
      </Field>
    </>
  );
}

/** Side-by-side markdown textarea + live preview — description blocks split the same
 *  way the agenda editor's do (blank-line-separated), see `parseAgendaText`. */
function DescriptionEditor({ description, onChange }: { description: string; onChange: (next: string) => void }) {
  const blocks = React.useMemo(() => parseAgendaText(description), [description]);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-metadataMedium">Description</span>
        {blocks.length > 0 && (
          <span className="text-footnote text-grey-03">
            {blocks.length} block{blocks.length === 1 ? '' : 's'}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Textarea
          value={description}
          onChange={e => onChange(e.target.value)}
          minRows={6}
          placeholder="Write content or type / to add a data block…"
          className="w-full resize-none rounded-lg border border-grey-02 p-3 text-metadata outline-none placeholder:text-grey-03"
        />
        <div className="flex flex-col gap-3 overflow-y-auto rounded-lg border border-grey-02 p-3">
          {blocks.length === 0 ? (
            <span className="text-metadata text-grey-03">Preview</span>
          ) : (
            blocks.map((block, i) => (
              <div key={i} className="text-metadata text-text">
                {renderMarkdownDocument(block.markdown)}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  chip,
  className,
  children,
}: {
  label: string;
  chip?: 'Ab' | '123';
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`flex flex-col gap-1 ${className ?? ''}`}>
      <div className="flex items-center justify-between">
        <span className="text-metadataMedium">{label}</span>
        {chip && (
          <span className="flex size-5 items-center justify-center rounded bg-grey-01 text-footnote text-grey-04">
            {chip}
          </span>
        )}
      </div>
      {children}
    </div>
  );
}
