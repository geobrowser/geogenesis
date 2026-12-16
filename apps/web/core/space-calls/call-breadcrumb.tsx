'use client';

import * as React from 'react';

import Link from 'next/link';

import { NavUtils } from '~/core/utils/utils';

import { spaceCallSeriesPath, spaceCallsTabPath } from './routes';
import { callDateLabel } from './series/format';

/** One step: a link, or the page itself when `href` is null. */
export type CallCrumb = { label: string; href: string | null };

export const CALL_BREADCRUMB_COPY = { space: 'Space', calls: 'Calls' } as const;

/**
 * A call's place (GEO-3885): space, Calls, a recurring series, then the call's date. `linked: false`
 * keeps Calls and the series as text, for when the Calls tab is off.
 */
export function callCrumbs(
  call: {
    space_id: string;
    space_name?: string | null;
    series?: { series_id: string; name: string; one_off: boolean } | null;
  },
  startsAt: string | null | undefined,
  { linked = true }: { linked?: boolean } = {}
): CallCrumb[] {
  const series = call.series && !call.series.one_off ? call.series : null;
  const date = startsAt ? callDateLabel(startsAt) : null;
  return [
    { label: call.space_name ?? CALL_BREADCRUMB_COPY.space, href: NavUtils.toSpace(call.space_id) },
    { label: CALL_BREADCRUMB_COPY.calls, href: linked ? spaceCallsTabPath(call.space_id) : null },
    ...(series
      ? [{ label: series.name, href: linked ? spaceCallSeriesPath(call.space_id, series.series_id) : null }]
      : []),
    ...(date ? [{ label: date, href: null }] : []),
  ];
}

export function CallBreadcrumb({ crumbs }: { crumbs: CallCrumb[] }) {
  return (
    <nav
      aria-label="Breadcrumb"
      className="flex flex-wrap items-center gap-1.5 text-footnoteMedium text-grey-04"
      data-testid="call-breadcrumb"
    >
      {crumbs.map((crumb, index) => (
        <React.Fragment key={`${crumb.label}-${index}`}>
          {index > 0 ? <span aria-hidden>/</span> : null}
          {crumb.href ? (
            <Link href={crumb.href} className="hover:text-text">
              {crumb.label}
            </Link>
          ) : (
            <span aria-current={index === crumbs.length - 1 ? 'page' : undefined}>{crumb.label}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}
