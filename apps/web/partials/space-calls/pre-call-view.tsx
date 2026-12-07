'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { callBadgeTime, callLongDateLabel, callTimeLabel } from '~/core/space-calls/series/format';

import { Text } from '~/design-system/text';

/** One step of the page's breadcrumb: a link, or the page itself when `href` is null. */
export type PreCallCrumb = { label: string; href: string | null };

/**
 * A scheduled call's page before it opens (GEO-3420): where it sits, when in the viewer's zone, when
 * its room opens, and the agenda, Remind me and #general passed in. The same route becomes the call
 * room when it opens.
 */
export function PreCallView({
  name,
  crumbs,
  meta,
  startsAt,
  endsAt,
  opensLabel,
  opensSoon,
  remind,
  agenda,
  editHref,
  manage,
  copyLink,
  lastTime,
  chat,
}: {
  name: string;
  crumbs: PreCallCrumb[];
  /** The line under the title: series, time, host, where its chat goes. */
  meta: React.ReactNode;
  startsAt: string;
  endsAt: string | null;
  /** "The room opens 10 min before · in 2 days". */
  opensLabel: string;
  /** Green while the call still runs to schedule; grey when paused. */
  opensSoon: boolean;
  remind: React.ReactNode;
  agenda: React.ReactNode;
  /** The series' schedule form, for editors. */
  editHref?: string | null;
  /** An editor's delete menu. */
  manage?: React.ReactNode;
  copyLink?: React.ReactNode;
  /** The series' previous call. */
  lastTime?: React.ReactNode;
  /** The space's #general, beside the page. */
  chat?: React.ReactNode;
}) {
  const date = callLongDateLabel(startsAt);
  const time = callTimeLabel(startsAt, endsAt);
  const at = Date.parse(startsAt);
  return (
    <div className="flex w-full flex-col" data-testid="pre-call-view">
      <header className="flex flex-col gap-2 border-b border-grey-02 px-8 pt-6 pb-5 md:px-4">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-breadcrumb text-grey-04">
          {crumbs.map((crumb, index) => (
            <React.Fragment key={`${crumb.label}-${index}`}>
              {index > 0 ? <span aria-hidden>/</span> : null}
              {crumb.href ? (
                <Link href={crumb.href} className="hover:text-text">
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current="page" className="text-text">
                  {crumb.label}
                </span>
              )}
            </React.Fragment>
          ))}
        </nav>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <Text as="h1" variant="largeTitle" className="wrap-anywhere">
              {name}
            </Text>
            <Text as="p" variant="metadata" color="grey-04" data-testid="pre-call-meta">
              {meta}
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {copyLink}
            {editHref ? (
              <Link
                href={editHref}
                className="inline-flex h-7 items-center rounded-full border border-grey-02 px-3 text-metadata hover:bg-grey-01"
              >
                Edit
              </Link>
            ) : null}
            {manage}
          </div>
        </div>
      </header>
      <div className={cx('flex w-full', chat ? 'lg:flex-col' : 'justify-center')}>
        <div className={cx('flex min-w-0 flex-col gap-8 px-8 py-7 md:px-4', chat ? 'flex-1' : 'w-full max-w-[880px]')}>
          <section
            aria-label="When"
            className="flex items-start gap-3.5 rounded-lg border border-grey-02 p-4"
            data-testid="pre-call-when"
          >
            {Number.isNaN(at) ? null : (
              <span
                aria-hidden
                className="flex h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-lg bg-grey-01 px-1.5"
              >
                <span className="text-footnoteMedium text-grey-04 uppercase">
                  {new Date(at).toLocaleDateString('en-US', { weekday: 'short' })}
                </span>
                <span className="text-metadataMedium font-semibold">{callBadgeTime(startsAt)}</span>
              </span>
            )}
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Text as="p" variant="quoteMedium">
                {date ? <time dateTime={startsAt}>{[date, time].filter(Boolean).join(' · ')}</time> : null}
              </Text>
              <Text as="p" variant="metadata" color="grey-04" className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cx('size-2 shrink-0 rounded-full', opensSoon ? 'bg-green' : 'bg-grey-03')}
                />
                {opensLabel}
              </Text>
              <div className="flex flex-wrap items-center gap-2 pt-1">{remind}</div>
            </div>
          </section>
          {agenda}
          {lastTime}
        </div>
        {chat ? (
          <aside
            aria-label="# general"
            className="sticky top-0 flex h-[calc(100dvh-180px)] min-h-[420px] w-[380px] shrink-0 flex-col self-start border-l border-grey-02 lg:static lg:h-[70dvh] lg:w-full lg:border-t lg:border-l-0"
            data-testid="pre-call-chat"
          >
            {chat}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
