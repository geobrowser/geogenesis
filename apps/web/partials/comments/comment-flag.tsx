import cx from 'classnames';

import { sourceHostname } from '~/core/templates/source-add/source-url';

import type { CommentEntity } from './types';

type Flag = NonNullable<CommentEntity['flag']>;

/** The flag's stance, beside the author's name. */
export function FlagStancePill({ stance }: { stance: Flag['stance'] }) {
  return (
    <span
      title={stance === 'Dispute' ? 'Disputes a passage on a page' : 'Adds context to a passage on a page'}
      className={cx(
        'inline-flex shrink-0 items-center rounded-xs px-1 py-px text-[0.6875rem] font-medium text-text',
        stance === 'Dispute' ? 'bg-errorTertiary' : 'bg-grey-01'
      )}
    >
      {stance}
    </span>
  );
}

/** The passage a flag quotes, and the page it's on. */
export function FlagQuote({ flag, quoteClass, metaClass }: { flag: Flag; quoteClass: string; metaClass: string }) {
  return (
    <div className="mb-1.5 flex flex-col gap-1">
      <blockquote className={cx(quoteClass, 'border-l-2 border-grey-02 pl-2 whitespace-pre-wrap text-grey-04 italic')}>
        {flag.quote}
      </blockquote>
      <span className={cx(metaClass, 'min-w-0 truncate text-grey-04')}>
        on{' '}
        <a href={flag.url} target="_blank" rel="noopener noreferrer" className="text-ctaPrimary hover:underline">
          {flag.pageTitle ?? sourceHostname(flag.url)}
        </a>
      </span>
    </div>
  );
}
