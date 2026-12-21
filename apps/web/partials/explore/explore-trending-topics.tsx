'use client';

import * as React from 'react';

import Link from 'next/link';

import type { ExploreTrendingTopic } from '~/core/explore/explore-trending-topics';
import { NavUtils } from '~/core/utils/utils';

import { FallbackImage } from '~/design-system/fallback-image';

import styles from './explore-trending-topics.module.css';

/** The prototype's pace: a lane crosses its own width at 8px a second. */
const LOOP_PX_PER_SECOND = 8;

/**
 * GEO-3970. "Trending topics" above Explore's first topic card (Featured tab, Best and For you): two
 * rows of chips drifting sideways, the second the other way, as the prototype draws them
 * (`trendingSection()` in app.js, `.trend-*` in guest.css).
 *
 * Each row is its chips twice, so the loop has no seam; the copy is hidden from assistive tech and
 * from Tab. The rows move only while the strip is on screen, stop under the pointer or keyboard
 * focus, and stand still (scrollable, no copy) under reduced motion.
 */
export function ExploreTrendingTopics({ topics }: { topics: readonly ExploreTrendingTopic[] }) {
  const headingId = React.useId();
  const sectionRef = React.useRef<HTMLElement>(null);
  const half = Math.ceil(topics.length / 2);
  const lanes = [topics.slice(0, half), topics.slice(half)].filter(lane => lane.length > 0);

  React.useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;

    let visibility: IntersectionObserver | undefined;
    if (typeof IntersectionObserver !== 'undefined') {
      visibility = new IntersectionObserver(entries => {
        for (const entry of entries) entry.target.toggleAttribute('data-running', entry.isIntersecting);
      });
      visibility.observe(section);
    }

    // The loop takes as long as one group is wide, so every lane drifts at the same speed.
    let size: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      size = new ResizeObserver(entries => {
        for (const entry of entries) {
          const width = entry.target.getBoundingClientRect().width;
          if (width > 0) entry.target.parentElement?.style.setProperty('--loop-time', `${width / LOOP_PX_PER_SECOND}s`);
        }
      });
      for (const group of section.querySelectorAll('[data-trend-group="first"]')) size.observe(group);
    }

    return () => {
      visibility?.disconnect();
      size?.disconnect();
    };
  }, []);

  return (
    <section ref={sectionRef} aria-labelledby={headingId} className={styles.section} data-testid="explore-trending">
      <h2 id={headingId} className={styles.heading}>
        Trending topics
      </h2>
      {lanes.map((lane, laneIndex) => (
        <div key={laneIndex} className={styles.lane}>
          <div className={styles.track}>
            <TrendGroup topics={lane} copy={false} />
            <TrendGroup topics={lane} copy />
          </div>
        </div>
      ))}
    </section>
  );
}

function TrendGroup({ topics, copy }: { topics: readonly ExploreTrendingTopic[]; copy: boolean }) {
  return (
    <div className={styles.group} aria-hidden={copy || undefined} data-trend-group={copy ? 'copy' : 'first'}>
      {topics.map(topic => (
        <Link
          key={topic.id}
          href={NavUtils.toEntity(topic.spaceId, topic.id)}
          className={styles.chip}
          tabIndex={copy ? -1 : undefined}
          data-geo-analytics-label={`Trending topic chip ${topic.name}`}
          data-geo-analytics-intent="open_topic"
        >
          <span className={styles.avatar} aria-hidden="true">
            {topic.imageUrl ? (
              <FallbackImage value={topic.imageUrl} sizes="22px" className="object-cover" />
            ) : (
              topic.name.trim().slice(0, 1).toUpperCase()
            )}
          </span>
          {topic.name}
        </Link>
      ))}
    </div>
  );
}
