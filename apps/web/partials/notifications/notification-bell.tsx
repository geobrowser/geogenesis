'use client';

import * as React from 'react';

import cx from 'classnames';

import { formatRelativeTime } from '~/core/community-calls/format';
import { useIsPhoneLayout } from '~/core/hooks/use-is-phone-layout';
import { useSpacesByIds } from '~/core/hooks/use-spaces-by-ids';
import type { FeedItem, FeedKind } from '~/core/notifications/feed-api';
import {
  newestActivity,
  useMarkNotificationsRead,
  useNotificationFeed,
  useUnreadCount,
} from '~/core/notifications/feed-hooks';
import { messageSegments } from '~/core/space-chat/mentions';
import { type ChatPerson, useChatPeople } from '~/core/space-chat/people';
import { normId } from '~/core/utils/norm-id';

import { BottomSheet } from '~/design-system/bottom-sheet';
import { NotificationEmpty } from '~/design-system/icons/notification-empty';
import { Menu } from '~/design-system/menu';
import { PrefetchLink } from '~/design-system/prefetch-link';

import {
  GENERIC_TITLE,
  badgeLabel,
  chatHeadline,
  groupByRecency,
  itemLink,
  newRepliesLabel,
} from './notification-rows';

const NO_PARTICIPANTS: ChatPerson[] = [];

/**
 * The bell (GEO-2999): signed in, `spaceChat` on, and only once geo-notifications answers the count,
 * so a service without the feed shows nothing. A dropdown on desktop, a sheet on a phone.
 */
export function NotificationBell({ compact = false }: { compact?: boolean }) {
  // The compact Explore bar has no room budgeted for it, so it neither shows nor polls there.
  return compact ? null : <Bell />;
}

function Bell() {
  const unread = useUnreadCount();
  const phone = useIsPhoneLayout();
  const [open, setOpen] = React.useState(false);
  const close = React.useCallback(() => setOpen(false), []);

  if (unread.data?.supported !== true) return null;
  const label = badgeLabel(unread.data.unread);

  const trigger = (
    <button
      type="button"
      aria-label={label ? `Notifications, ${label} unread` : 'Notifications'}
      data-testid="notification-bell"
      className={cx(
        'relative flex size-8 items-center justify-center rounded-full text-text transition-colors',
        open ? 'bg-divider' : 'hover:bg-grey-01 focus:bg-grey-01'
      )}
    >
      <NotificationEmpty />
      {label ? (
        <span
          data-testid="notification-badge"
          className="absolute -top-0.5 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-ctaPrimary px-1 text-[10px] leading-none font-medium text-white"
        >
          {label}
        </span>
      ) : null}
    </button>
  );

  if (phone) {
    return (
      <BottomSheet open={open} onOpenChange={setOpen} trigger={trigger} title="Notifications" showTitle>
        <NotificationPanel open={open} onNavigate={close} />
      </BottomSheet>
    );
  }

  return (
    <Menu
      open={open}
      onOpenChange={setOpen}
      trigger={trigger}
      asChild
      align="end"
      className="w-[400px] max-w-[400px]!"
      viewportClassName="w-full max-h-[min(560px,75vh)] min-h-0 overflow-y-auto overscroll-contain bg-white"
    >
      <NotificationPanel open={open} onNavigate={close} showTitle />
    </Menu>
  );
}

function NotificationPanel({
  open,
  onNavigate,
  showTitle = false,
}: {
  open: boolean;
  onNavigate: () => void;
  showTitle?: boolean;
}) {
  const [kind, setKind] = React.useState<FeedKind>('all');
  const feed = useNotificationFeed(kind, open);
  const { markRead, markAllRead, markingAll } = useMarkNotificationsRead();
  const items = React.useMemo(() => feed.data?.items ?? [], [feed.data]);
  const anyUnread = items.some(item => !item.read);

  const personIds = React.useMemo(() => {
    const ids: string[] = [];
    for (const item of items) {
      if (!item.chat) continue;
      ids.push(item.chat.actorId);
      for (const segment of messageSegments(item.chat.excerpt)) {
        if (segment.kind === 'mention') ids.push(segment.personId);
      }
    }
    return ids;
  }, [items]);
  const people = useChatPeople(personIds, NO_PARTICIPANTS);
  const spaceIds = React.useMemo(() => items.flatMap(item => (item.chat ? [item.chat.spaceId] : [])), [items]);
  const { spacesById } = useSpacesByIds(spaceIds);
  const groups = React.useMemo(() => groupByRecency(items), [items]);

  return (
    <div className="flex flex-col" data-testid="notification-panel">
      <div className="flex items-center justify-between gap-3 px-3 pt-3 pb-2">
        <div className="flex items-center gap-1">
          {showTitle ? <span className="mr-2 text-smallTitle text-text">Notifications</span> : null}
          <div className="flex items-center gap-1" role="tablist" aria-label="Notifications">
            {(['all', 'mentions'] as const).map(tab => (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={kind === tab}
                onClick={() => setKind(tab)}
                className={cx(
                  'rounded-full px-2.5 py-1 text-metadataMedium transition-colors',
                  kind === tab ? 'bg-text text-white' : 'text-grey-04 hover:bg-grey-01 hover:text-text'
                )}
              >
                {tab === 'all' ? 'All' : 'Mentions'}
              </button>
            ))}
          </div>
        </div>
        <button
          type="button"
          disabled={!anyUnread || markingAll}
          onClick={() => markAllRead(newestActivity(items))}
          className="text-metadataMedium text-ctaPrimary disabled:text-grey-03"
        >
          Mark all read
        </button>
      </div>

      {feed.data?.chatUnavailable ? (
        <div className="mx-3 mb-2 flex items-center justify-between gap-2 rounded-md bg-grey-01 px-3 py-2 text-metadata text-grey-04">
          <span>Chat notifications couldn’t be loaded.</span>
          <button type="button" className="text-metadataMedium text-text" onClick={() => void feed.refetch()}>
            Retry
          </button>
        </div>
      ) : null}

      {feed.isPending ? (
        <p className="px-4 py-8 text-center text-metadata text-grey-04">Loading…</p>
      ) : feed.isError ? (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-metadata text-grey-04">
          <span>Notifications couldn’t be loaded.</span>
          <button type="button" className="text-metadataMedium text-text" onClick={() => void feed.refetch()}>
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <div
          className="flex flex-col items-center gap-2 px-4 py-10 text-center text-grey-04"
          data-testid="notification-empty"
        >
          <NotificationEmpty color="grey-04" />
          <span className="text-metadata">
            {kind === 'mentions' ? 'No mentions or replies yet' : 'You’re all caught up'}
          </span>
        </div>
      ) : (
        <ul className="pb-2">
          {groups.map(group => (
            <li key={group.label}>
              <p className="px-4 pt-2 pb-1 text-footnoteMedium text-grey-04">{group.label}</p>
              <ul>
                {group.items.map(item => (
                  <li key={item.id}>
                    <NotificationRow
                      item={item}
                      people={people}
                      spaceName={item.chat ? (spacesById.get(item.chat.spaceId)?.entity?.name ?? null) : null}
                      onOpen={() => {
                        if (!item.read) markRead([item.id]);
                        onNavigate();
                      }}
                    />
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function personName(people: Map<string, ChatPerson>, id: string) {
  return people.get(normId(id))?.name ?? 'Someone';
}

function Excerpt({ text, people }: { text: string; people: Map<string, ChatPerson> }) {
  if (!text) return <span className="italic">Sent an attachment</span>;
  return (
    <>
      {messageSegments(text).map((segment, index) =>
        segment.kind === 'text' ? (
          <React.Fragment key={index}>{segment.text}</React.Fragment>
        ) : (
          <span key={index} className="font-medium text-text">
            @{personName(people, segment.personId)}
          </span>
        )
      )}
    </>
  );
}

function NotificationRow({
  item,
  people,
  spaceName,
  onOpen,
}: {
  item: FeedItem;
  people: Map<string, ChatPerson>;
  spaceName: string | null;
  onOpen: () => void;
}) {
  const origin = typeof window === 'undefined' ? null : window.location.origin;
  const href = itemLink(item, origin);
  const at = Date.parse(item.activityAt);
  const chat = item.chat;
  const replies = chat ? newRepliesLabel(chat) : null;

  const body = (
    <div className="flex w-full items-start gap-3 px-4 py-2.5 text-left">
      <span
        aria-hidden
        className={cx('mt-1.5 size-2 shrink-0 rounded-full', item.read ? 'bg-transparent' : 'bg-ctaPrimary')}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cx('text-metadata', item.read ? 'text-grey-04' : 'text-text')}>
          {chat ? chatHeadline(item.type, chat, personName(people, chat.actorId)) : (item.title ?? GENERIC_TITLE)}
        </span>
        {chat ? (
          <span className="line-clamp-2 text-metadata text-grey-04">
            <Excerpt text={chat.excerpt} people={people} />
          </span>
        ) : item.body ? (
          <span className="line-clamp-2 text-metadata text-grey-04">{item.body}</span>
        ) : null}
        <span
          className="text-footnote text-grey-04"
          title={Number.isNaN(at) ? undefined : new Date(at).toLocaleString()}
        >
          {[Number.isNaN(at) ? null : formatRelativeTime(at), replies, spaceName].filter(Boolean).join(' · ')}
        </span>
      </span>
    </div>
  );

  const rowClass = 'block w-full transition-colors hover:bg-grey-01 focus:bg-grey-01 focus:outline-none';
  if (!href) {
    return (
      <button type="button" className={rowClass} onClick={onOpen} data-testid="notification-row">
        {body}
      </button>
    );
  }
  if (href.startsWith('/')) {
    return (
      <PrefetchLink href={href} className={rowClass} onClick={onOpen} data-testid="notification-row">
        {body}
      </PrefetchLink>
    );
  }
  return (
    <a
      href={href}
      className={rowClass}
      onClick={onOpen}
      target="_blank"
      rel="noreferrer"
      data-testid="notification-row"
    >
      {body}
    </a>
  );
}
