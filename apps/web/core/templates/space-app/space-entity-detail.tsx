'use client';

import cx from 'classnames';
import Link from 'next/link';
import * as React from 'react';

import { TEMPLATE_CARD_SURFACE } from '~/core/templates/primitives/template-shell';

import { TOUCH_HIT_AREA } from './touch-target';

export interface EntityDetailBadge {
  label: string;
  tone?: 'dark' | 'blue' | 'purple' | 'subtle';
}

export interface EntityKeyFact {
  label: string;
  value: string;
  href?: string;
}

export interface EntityBreadcrumbCrumb {
  label: string;
  href?: string;
}

export interface EntityProvenanceSource {
  readonly spaceId: string;
  readonly spaceName: string;
  readonly statementCount: number;
}

export interface EntityTypeTag {
  readonly id: string;
  readonly name?: string | null;
}

/** Compact breadcrumb bar for any Space app entity detail page with optional right-aligned shortcut. */
export function EntityDetailBreadcrumbs({
  crumbs,
  trailing,
}: {
  crumbs: readonly EntityBreadcrumbCrumb[];
  trailing?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <nav aria-label="Breadcrumb" className="flex min-w-0 flex-wrap items-center gap-1.5 text-[12.5px] text-grey-04">
        {crumbs.map((crumb, idx) => (
          <React.Fragment key={`${crumb.label}-${idx}`}>
            {idx > 0 && <span aria-hidden className="text-grey-03">/</span>}
            {crumb.href ? (
              <Link
                href={crumb.href}
                className={cx('relative font-medium text-grey-04 transition-colors hover:text-text', TOUCH_HIT_AREA)}
              >
                {crumb.label}
              </Link>
            ) : (
              <span className="truncate font-medium text-text">{crumb.label}</span>
            )}
          </React.Fragment>
        ))}
      </nav>
      {trailing}
    </div>
  );
}

/**
 * Editorial split hero card for any Space app entity detail page:
 * 7-col media frame + 5-col title, Name Case eyebrow, badges, key facts grid, and customizable actions.
 */
export function EntityDetailHero({
  title,
  eyebrow,
  description,
  imageUrl,
  fallbackGradientClassName = 'from-[#e5edfd] via-[#eef3ff] to-[#e2e8fa]',
  badges = [],
  keyFacts = [],
  actions,
  primaryAction,
}: {
  title: string;
  eyebrow: string;
  description: string | null;
  imageUrl: string | null;
  fallbackGradientClassName?: string;
  badges?: readonly EntityDetailBadge[];
  keyFacts?: readonly EntityKeyFact[];
  /** Custom action buttons rendered before the primary external CTA (e.g. Save to list, Share). */
  actions?: React.ReactNode;
  primaryAction?: { label: string; href: string; external?: boolean } | null;
}) {
  const [imgFailed, setImgFailed] = React.useState(false);

  React.useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  return (
    <section
      className={cx(
        TEMPLATE_CARD_SURFACE,
        'grid grid-cols-12 overflow-hidden lg:grid-cols-1'
      )}
    >
      <div className="relative col-span-7 min-h-[340px] overflow-hidden bg-grey-01 lg:col-span-1 lg:aspect-[16/10] lg:min-h-0">
        {imageUrl && !imgFailed ? (
          <img
            src={imageUrl}
            alt={title}
            loading="eager"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div
            className={cx(
              'flex h-full min-h-[300px] w-full flex-col items-center justify-center bg-gradient-to-br p-8 text-center',
              fallbackGradientClassName
            )}
          >
            <span className="text-[44px] font-semibold tracking-tight text-text/20">{title.slice(0, 2).toUpperCase()}</span>
            <span className="mt-1.5 text-[12px] font-medium text-grey-04">{eyebrow}</span>
          </div>
        )}
      </div>

      <div className="col-span-5 flex flex-col justify-between gap-5 p-6 lg:col-span-1 mobile:p-4">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12.5px] font-semibold text-ctaPrimary">{eyebrow}</span>
            {badges.map(badge => (
              <span
                key={badge.label}
                className={cx(
                  'inline-flex h-5 items-center rounded-full px-2.5 text-[11px] font-semibold',
                  badge.tone === 'dark' && 'bg-text text-white',
                  badge.tone === 'blue' && 'bg-ctaTertiary text-ctaPrimary',
                  badge.tone === 'purple' && 'bg-purple text-white',
                  (!badge.tone || badge.tone === 'subtle') && 'bg-grey-01 text-text'
                )}
              >
                {badge.label}
              </span>
            ))}
          </div>

          <h1 className="m-0 text-[30px] leading-[1.12] font-semibold tracking-[-0.025em] text-text mobile:text-[24px]">
            {title}
          </h1>

          {description && (
            <p className="m-0 text-[14.5px] leading-relaxed text-grey-05">{description}</p>
          )}
        </div>

        {keyFacts.length > 0 && (
          <dl className="m-0 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-divider pt-4">
            {keyFacts.slice(0, 6).map(item => (
              <div key={item.label} className="min-w-0">
                <dt className="text-[11.5px] font-medium text-grey-04">{item.label}</dt>
                <dd className="m-0 mt-0.5 truncate text-[13.5px] font-semibold text-text">
                  {item.href ? (
                    <Link href={item.href} className="text-text transition-colors hover:text-ctaPrimary">
                      {item.value}
                    </Link>
                  ) : (
                    item.value
                  )}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <div className="flex flex-wrap items-center gap-2 border-t border-divider pt-4">
          {actions}
          {primaryAction &&
            (primaryAction.external ? (
              <a
                href={primaryAction.href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-text px-4 text-[13px] font-medium text-white transition-colors hover:bg-ctaPrimary"
              >
                <span>{primaryAction.label}</span>
                <span aria-hidden>↗</span>
              </a>
            ) : (
              <Link
                href={primaryAction.href}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-text px-4 text-[13px] font-medium text-white transition-colors hover:bg-ctaPrimary"
              >
                <span>{primaryAction.label}</span>
                <span aria-hidden>→</span>
              </Link>
            ))}
        </div>
      </div>
    </section>
  );
}

/** Structured key-value details card for any entity detail page. */
export function EntityFactCard({
  title,
  facts,
}: {
  title: string;
  facts: readonly EntityKeyFact[];
}) {
  if (facts.length === 0) return null;
  return (
    <section className={cx(TEMPLATE_CARD_SURFACE, 'p-5')}>
      <h2 className="m-0 text-[16px] font-semibold text-text">{title}</h2>
      <dl className="m-0 mt-4 grid grid-cols-2 gap-x-6 gap-y-4 mobile:grid-cols-1">
        {facts.map(fact => (
          <div key={fact.label} className="min-w-0 border-b border-divider/60 pb-2.5 last:border-b-0">
            <dt className="text-[11.5px] font-medium text-grey-04">{fact.label}</dt>
            <dd className="m-0 mt-1 text-[13.5px] font-medium text-text">
              {fact.href ? (
                <Link href={fact.href} className="text-ctaPrimary hover:underline">
                  {fact.value}
                </Link>
              ) : (
                fact.value
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Transparent Knowledge source provenance + types + external reference strip. */
export function EntityProvenanceBar({
  sources,
  types,
  wikidataId,
  wikipediaUrl,
}: {
  sources: readonly EntityProvenanceSource[];
  types: readonly EntityTypeTag[];
  wikidataId?: string | null;
  wikipediaUrl?: string | null;
}) {
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-divider bg-white/80 px-4 py-3 text-[12px] text-grey-04">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-text">Sources</span>
        {sources.map(src => (
          <span
            key={src.spaceId}
            className="inline-flex items-center gap-1 rounded-full bg-grey-01 px-2.5 py-0.5 text-[11.5px] font-medium text-grey-05"
          >
            <span>{src.spaceName}</span>
            <span className="text-grey-03">· {src.statementCount} facts</span>
          </span>
        ))}
        {types.slice(0, 4).map(t => (
          <span
            key={t.id}
            className="inline-flex items-center rounded-full border border-divider bg-white px-2 py-0.5 text-[11px] text-grey-04"
          >
            {t.name ?? t.id.slice(0, 8)}
          </span>
        ))}
      </div>

      <div className="flex items-center gap-3">
        {wikidataId && (
          <a
            href={`https://www.wikidata.org/wiki/${encodeURIComponent(wikidataId)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-grey-04 hover:text-text"
          >
            Wikidata ({wikidataId}) ↗
          </a>
        )}
        {wikipediaUrl && (
          <a
            href={wikipediaUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-grey-04 hover:text-text"
          >
            Wikipedia ↗
          </a>
        )}
      </div>
    </section>
  );
}
