import * as React from 'react';

import cx from 'classnames';

/**
 * A titled chip section on a topic space's homepage: "Featured topics" (GEO-3909) and, below it,
 * "Subtopics". One heading style so the two read as sibling sections.
 */
export function ChipSection({
  headingId,
  title,
  className,
  children,
}: {
  headingId: string;
  title: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={headingId} className={cx('flex flex-col gap-2.5', className)}>
      <h2 id={headingId} className="m-0 text-smallTitle font-semibold text-text">
        {title}
      </h2>
      {children}
    </section>
  );
}
