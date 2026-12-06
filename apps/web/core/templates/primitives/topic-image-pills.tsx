'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import type { ClaimTopicPillModel } from '../models';
import { resolveTemplateImageUrl } from '../ontology';

const INITIAL_VISIBLE_TOPICS = 9;

function TopicPillThumbnail({ label, imageUrl }: { label: string; imageUrl?: string | null }) {
  const resolved = resolveTemplateImageUrl(imageUrl);
  const [failed, setFailed] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
    setLoaded(false);
  }, [resolved]);

  const initial = label.trim()[0]?.toUpperCase() ?? '';
  const showImage = Boolean(resolved) && !failed;

  return (
    <span
      aria-hidden
      className="relative inline-grid size-5 shrink-0 place-items-center overflow-hidden rounded-full bg-grey-01 text-[10px] font-semibold text-grey-04"
    >
      {(!showImage || !loaded) && <span>{initial}</span>}
      {showImage && (
        <img
          src={resolved ?? undefined}
          alt=""
          decoding="async"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={cx(
            'absolute inset-0 h-full w-full object-cover transition-opacity duration-150',
            loaded ? 'opacity-100' : 'opacity-0'
          )}
        />
      )}
    </span>
  );
}

/**
 * Rounded Topic pills with circular thumbnail images (matching Geo Genesis's `SpacePill` aesthetic),
 * monogram fallback when a topic has no Avatar/Cover image, and `Show N more` toggle past 9 pills.
 */
export function TopicImagePills({
  topics,
  title = 'Topics',
  density = 'default',
  className,
  chipAnalytics,
}: {
  topics: readonly ClaimTopicPillModel[];
  title?: string;
  density?: 'default' | 'rail';
  className?: string;
  chipAnalytics?: { label: string; intent: string };
}) {
  const [showAll, setShowAll] = React.useState(false);

  if (topics.length === 0) return null;

  const isRail = density === 'rail';
  const maxVisible = isRail ? 8 : INITIAL_VISIBLE_TOPICS;
  const visible = showAll ? topics : topics.slice(0, maxVisible);
  const hidden = Math.max(0, topics.length - maxVisible);
  const analyticsProps = chipAnalytics
    ? { 'data-geo-analytics-label': chipAnalytics.label, 'data-geo-analytics-intent': chipAnalytics.intent }
    : {};

  const pillClasses = cx(
    'inline-flex max-w-full items-center rounded-full border border-grey-02 bg-white font-medium text-text no-underline transition-colors hover:border-text',
    isRail
      ? 'gap-1.5 py-1 pr-2.5 pl-1.5 text-[13.5px] leading-[18px]'
      : 'gap-2 py-1.5 pr-3 pl-2 text-[14.5px] leading-[18px]'
  );

  return (
    <section aria-label={title} className={cx('flex flex-col', isRail ? 'gap-2.5' : 'gap-3.5', className)}>
      <h2
        className={cx(
          'm-0 font-semibold text-text',
          isRail ? 'text-[16px] leading-[22px] tracking-[-0.01em]' : 'text-mediumTitle'
        )}
      >
        {title}
      </h2>
      <div className={cx('flex flex-wrap items-center', isRail ? 'gap-1.5' : 'gap-2')}>
        {visible.map(topic =>
          topic.href ? (
            <Link key={topic.id} href={topic.href} className={pillClasses} {...analyticsProps}>
              <TopicPillThumbnail label={topic.label} imageUrl={topic.imageUrl} />
              <span className="min-w-0 truncate">{topic.label}</span>
            </Link>
          ) : topic.onSelect ? (
            <button
              key={topic.id}
              type="button"
              onClick={topic.onSelect}
              className={cx(pillClasses, 'cursor-pointer')}
              {...analyticsProps}
            >
              <TopicPillThumbnail label={topic.label} imageUrl={topic.imageUrl} />
              <span className="min-w-0 truncate">{topic.label}</span>
            </button>
          ) : (
            <span key={topic.id} className={pillClasses}>
              <TopicPillThumbnail label={topic.label} imageUrl={topic.imageUrl} />
              <span className="min-w-0 truncate">{topic.label}</span>
            </span>
          )
        )}
        {hidden > 0 && (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll(prev => !prev)}
            className="inline-flex cursor-pointer items-center rounded-full border border-grey-02 bg-white px-3 py-1.5 text-[14px] leading-[18px] font-medium text-grey-04 transition-colors hover:border-text hover:text-text"
          >
            {showAll ? 'Show less' : `Show ${hidden} more`}
          </button>
        )}
      </div>
    </section>
  );
}
