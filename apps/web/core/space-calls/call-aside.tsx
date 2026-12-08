'use client';

import * as React from 'react';

import cx from 'classnames';

import { renderMarkdownDocument } from '~/core/state/editor/markdown-render';

import { Text } from '~/design-system/text';

export const CALL_ASIDE_COPY = {
  agenda: 'Agenda',
  chat: 'Chat',
  noAgenda: 'No agenda yet.',
  fromSeries: 'From the series description.',
  newMessages: 'new messages',
} as const;

export type CallAsideTab = 'agenda' | 'chat';

/** The agenda a live call shows: its own, else its series' description; empty when neither is set. */
export function liveCallAgenda(call: {
  agenda?: { body: string } | null;
  series?: { description?: string | null } | null;
}): { markdown: string; fromSeries: boolean } {
  const own = call.agenda?.body?.trim() ?? '';
  if (own) return { markdown: own, fromSeries: false };
  const series = call.series?.description?.trim() ?? '';
  return { markdown: series, fromSeries: series.length > 0 };
}

/**
 * A live call's aside (GEO-3885): Agenda and Chat tabs, with a dot on Chat for a message that came
 * while the agenda was showing. The chat stays mounted under the agenda, so it keeps its place.
 */
export function CallAside({
  tab,
  onTab,
  agenda,
  chat,
  chatMark,
}: {
  tab: CallAsideTab;
  onTab: (tab: CallAsideTab) => void;
  agenda: { markdown: string; fromSeries: boolean };
  /** The call's chat; `null` without one, which leaves the agenda alone. */
  chat: React.ReactNode | null;
  chatMark: boolean;
}) {
  const ids = React.useId();
  const shown: CallAsideTab = chat ? tab : 'agenda';
  const tabs: CallAsideTab[] = chat ? ['agenda', 'chat'] : ['agenda'];
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="call-aside">
      <div role="tablist" aria-label="Call" className="flex shrink-0 gap-4 border-b border-grey-02 px-4">
        {tabs.map(id => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${ids}-${id}-tab`}
            aria-controls={`${ids}-${id}-panel`}
            aria-selected={shown === id}
            onClick={() => onTab(id)}
            data-geo-analytics-label={`Call aside ${id}`}
            className={cx(
              '-mb-px flex h-10 items-center gap-1.5 border-b-2 text-metadataMedium',
              shown === id ? 'border-text text-text' : 'border-transparent text-grey-04 hover:text-text'
            )}
          >
            {CALL_ASIDE_COPY[id]}
            {id === 'chat' && chatMark && shown !== 'chat' ? (
              <>
                <span aria-hidden className="size-1.5 rounded-full bg-ctaPrimary" data-testid="call-aside-chat-mark" />
                <span className="sr-only">{CALL_ASIDE_COPY.newMessages}</span>
              </>
            ) : null}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`${ids}-agenda-panel`}
        aria-labelledby={`${ids}-agenda-tab`}
        hidden={shown !== 'agenda'}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        {agenda.markdown ? (
          <div className="flex flex-col gap-2">
            <div className="text-metadata wrap-anywhere text-text">{renderMarkdownDocument(agenda.markdown)}</div>
            {agenda.fromSeries ? (
              <Text as="p" variant="footnote" color="grey-04">
                {CALL_ASIDE_COPY.fromSeries}
              </Text>
            ) : null}
          </div>
        ) : (
          <Text as="p" variant="metadata" color="grey-04">
            {CALL_ASIDE_COPY.noAgenda}
          </Text>
        )}
      </div>
      {chat ? (
        <div
          role="tabpanel"
          id={`${ids}-chat-panel`}
          aria-labelledby={`${ids}-chat-tab`}
          hidden={shown !== 'chat'}
          className={cx('min-h-0 flex-1 flex-col', shown === 'chat' ? 'flex' : 'hidden')}
        >
          {chat}
        </div>
      ) : null}
    </div>
  );
}
