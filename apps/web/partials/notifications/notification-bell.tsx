'use client';

import * as React from 'react';

import cx from 'classnames';
import { MotionConfig, motion } from 'framer-motion';
import { createPortal } from 'react-dom';

import { HUB_ICON_BUTTON_CLASS_NAME, hubPillClassName } from '~/core/debates/matchmaking/hub-pill-button';
import { useDebatesHub } from '~/core/debates/matchmaking/use-debates-hub';
import { useFocusTrap } from '~/core/debates/matchmaking/use-focus-trap';
import { useIsMobileLayout } from '~/core/hooks/use-is-mobile-layout';
import { useMobileSheetDrag } from '~/core/hooks/use-mobile-sheet-drag';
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

import { Avatar } from '~/design-system/avatar';
import { CloseSmall } from '~/design-system/icons/close-small';
import { NotificationEmpty } from '~/design-system/icons/notification-empty';
import { MobileSheetSurface } from '~/design-system/mobile-sheet-surface';
import { PrefetchLink } from '~/design-system/prefetch-link';

import {
  GENERIC_TITLE,
  type HeadlinePart,
  badgeLabel,
  chatAction,
  chatHeadline,
  chatMeta,
  itemLink,
  timeAgo,
} from './notification-rows';

const NO_PARTICIPANTS: ChatPerson[] = [];
/** As the debates hub's phone sheet. */
const MOBILE_SHEET_TOP_OFFSET_PX = 120;

/**
 * The bell (GEO-2999): shown once geo-notifications answers the count. Its panel takes the debates
 * hub's place: a right-hand column on desktop, a sheet on a phone.
 */
export function NotificationBell({ compact = false }: { compact?: boolean }) {
  // The compact Explore bar has no room budgeted for it, so it neither shows nor polls there.
  return compact ? null : <Bell />;
}

function Bell() {
  const unread = useUnreadCount();
  const [open, setOpen] = React.useState(false);
  const hub = useDebatesHub();
  const close = React.useCallback(() => setOpen(false), []);

  // One panel at a time: the hub opening closes this, and this opening closes the hub.
  const hubOpen = hub.isOpen;
  React.useEffect(() => {
    if (hubOpen) setOpen(false);
  }, [hubOpen]);

  if (unread.data?.supported !== true) return null;
  const label = badgeLabel(unread.data.unread);

  return (
    <>
      <button
        type="button"
        aria-label={label ? `Notifications, ${label} unread` : 'Notifications'}
        aria-expanded={open}
        data-testid="notification-bell"
        data-notification-opener
        onClick={() => {
          if (!open) hub.close();
          setOpen(!open);
        }}
        className={cx(
          'relative grid size-7 place-items-center rounded-full transition-colors',
          open ? 'bg-divider text-text' : 'text-grey-04 hover:bg-grey-01 hover:text-text'
        )}
      >
        <NotificationEmpty />
        {label ? (
          <span
            data-testid="notification-badge"
            className="absolute -top-[3px] -right-[5px] h-4 min-w-4 rounded-full bg-red-01 px-1 text-center text-[11px] leading-4 font-medium text-white shadow-[0_0_0_2px_#fff]"
          >
            {label}
          </span>
        ) : null}
      </button>
      {open ? <NotificationPanel onClose={close} /> : null}
    </>
  );
}

function NotificationPanel({ onClose }: { onClose: () => void }) {
  const isMobile = useIsMobileLayout();
  const { setOverlayElement, sheetStyle, sheetControlsRef, sheet } = useMobileSheetDrag({
    enabled: isMobile,
    onDismiss: onClose,
    peekTopPx: MOBILE_SHEET_TOP_OFFSET_PX,
  });
  const sheetRef = useFocusTrap(isMobile);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  // Desktop: a press outside the column closes it; the bell toggles it itself.
  React.useEffect(() => {
    if (isMobile) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest('[data-notification-panel], [data-notification-opener], [data-radix-portal], [role="dialog"]')
      ) {
        return;
      }
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [isMobile, onClose]);

  if (typeof document === 'undefined' || !document.body) return null;
  const body = <NotificationPanelBody onClose={onClose} />;

  if (isMobile) {
    return createPortal(
      <MotionConfig reducedMotion="user">
        <motion.div
          ref={setOverlayElement}
          className="fixed inset-0 z-[200] overscroll-none"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.15 }}
        >
          <div aria-hidden className="absolute inset-0 bg-grey-04/50" onClick={onClose} />
          <MobileSheetSurface
            ref={sheetRef as React.RefObject<HTMLDivElement>}
            tabIndex={-1}
            data-notification-panel
            role="dialog"
            aria-modal="true"
            aria-label="Notifications"
            sheetStyle={sheetStyle}
            sheetControlsRef={sheetControlsRef}
            sheet={sheet}
          >
            {body}
          </MobileSheetSurface>
        </motion.div>
      </MotionConfig>,
      document.body
    );
  }

  return createPortal(
    <aside
      data-notification-panel
      aria-label="Notifications"
      className="shadow-2xl fixed top-11 right-0 bottom-0 z-[200] flex w-[min(400px,100vw)] shrink-0 flex-col overflow-hidden border-l border-grey-02 bg-white"
    >
      {body}
    </aside>,
    document.body
  );
}

function NotificationPanelBody({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = React.useState<FeedKind>('all');
  const feed = useNotificationFeed(kind, true);
  const { markRead, markAllRead, markingAll } = useMarkNotificationsRead();
  const items = React.useMemo(() => feed.data?.items ?? [], [feed.data]);
  const anyUnread = items.some(item => !item.read);

  const personIds = React.useMemo(() => {
    const ids: string[] = [];
    for (const item of items) {
      if (!item.chat) continue;
      if (item.chat.actorId) ids.push(item.chat.actorId);
      for (const segment of messageSegments(item.chat.excerpt)) {
        if (segment.kind === 'mention') ids.push(segment.personId);
      }
    }
    return ids;
  }, [items]);
  const people = useChatPeople(personIds, NO_PARTICIPANTS);
  const spaceIds = React.useMemo(() => items.flatMap(item => (item.chat ? [item.chat.spaceId] : [])), [items]);
  const { spacesById } = useSpacesByIds(spaceIds);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="notification-panel">
      <div className="flex shrink-0 items-start gap-2 px-4 pt-3.5">
        <div className="relative flex-1 pb-2 after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-grey-02">
          <h2 className="relative inline-block pt-3 pb-0.5 text-quoteMedium text-text">
            Notifications
            <span aria-hidden className="absolute inset-x-0 -bottom-2 z-10 h-px bg-text" />
          </h2>
        </div>
        <button
          type="button"
          aria-label="Close notifications"
          onClick={onClose}
          className={cx(HUB_ICON_BUTTON_CLASS_NAME, 'mt-2')}
        >
          <CloseSmall />
        </button>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 px-4 pt-3 pb-1">
        <div className="flex gap-1.5" role="tablist" aria-label="Show">
          {(['all', 'mentions'] as const).map(tab => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={kind === tab}
              onClick={() => setKind(tab)}
              className={cx(
                'inline-flex h-6.5 items-center rounded-full border px-2.5 text-metadata whitespace-nowrap transition-colors',
                kind === tab
                  ? 'border-transparent bg-text text-white'
                  : 'border-grey-02 text-text hover:border-text hover:bg-grey-01'
              )}
            >
              {tab === 'all' ? 'All' : 'Mentions'}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={!anyUnread || markingAll}
          onClick={() =>
            // Mentions lists only some kinds, so it marks what it lists; All marks everything up to its newest.
            kind === 'all'
              ? markAllRead(newestActivity(items))
              : markRead(items.filter(item => !item.read).map(item => item.id))
          }
          className="text-metadata text-ctaPrimary disabled:text-grey-03"
        >
          Mark all read
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
        {feed.data?.chatUnavailable ? (
          <div className="mx-4 mt-2 flex items-center justify-between gap-2 rounded-md bg-grey-01 px-3 py-2 text-breadcrumb leading-[18px] font-normal text-grey-04">
            <span>Chat notifications couldn’t be loaded.</span>
            <button type="button" className="text-text" onClick={() => void feed.refetch()}>
              Retry
            </button>
          </div>
        ) : null}

        {feed.isPending ? (
          <p className="px-4 py-8 text-center text-metadata text-grey-04">Loading…</p>
        ) : feed.isError ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-metadata text-grey-04">
            <span>Notifications couldn’t be loaded.</span>
            <button type="button" className="text-text" onClick={() => void feed.refetch()}>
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
          <ul className="pt-1">
            {items.map(item => (
              <li key={item.id}>
                <NotificationRow
                  item={item}
                  people={people}
                  spaceName={item.chat ? (spacesById.get(item.chat.spaceId)?.entity?.name ?? null) : null}
                  onOpen={() => {
                    if (!item.read) markRead([item.id]);
                    onClose();
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function personOf(people: Map<string, ChatPerson>, id: string): ChatPerson | null {
  return people.get(normId(id)) ?? null;
}

function Excerpt({ text, people }: { text: string; people: Map<string, ChatPerson> }) {
  if (!text) return <span className="italic">Sent an attachment</span>;
  return (
    <>
      {messageSegments(text).map((segment, index) => (
        <React.Fragment key={index}>
          {segment.kind === 'text' ? segment.text : `@${personOf(people, segment.personId)?.name ?? 'Someone'}`}
        </React.Fragment>
      ))}
    </>
  );
}

function Headline({ parts }: { parts: HeadlinePart[] }) {
  return (
    <>
      {parts.map((part, index) =>
        part.bold ? (
          <b key={index} className="font-medium">
            {part.text}
          </b>
        ) : (
          <React.Fragment key={index}>{part.text}</React.Fragment>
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
  const when = Number.isNaN(at) ? null : timeAgo(at);
  const chat = item.chat;
  const actor = chat?.actorId ? personOf(people, chat.actorId) : null;
  const action = chat ? chatAction(item.type, chat) : null;

  const body = (
    <div className="relative grid w-full grid-cols-[32px_1fr] gap-2.5 px-4 py-3 text-left">
      <span className="block size-8 overflow-hidden rounded-full">
        {chat?.actorId ? (
          <Avatar avatarUrl={actor?.avatarUrl} value={actor?.avatarSeed ?? normId(chat.actorId)} size={32} />
        ) : (
          <span className="grid size-8 place-items-center bg-grey-01 text-grey-04">
            <NotificationEmpty />
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-col pr-4">
        <span className="text-metadata text-text">
          {chat ? (
            <Headline parts={chatHeadline(item.type, chat, actor?.name ?? 'Someone', spaceName)} />
          ) : (
            (item.title ?? GENERIC_TITLE)
          )}
        </span>
        <span
          className="mt-0.5 flex items-center text-breadcrumb leading-[18px] font-normal text-grey-04"
          title={Number.isNaN(at) ? undefined : new Date(at).toLocaleString()}
        >
          {chat?.call?.status === 'live' ? (
            <span aria-hidden className="mr-1 size-1.5 shrink-0 animate-pulse rounded-full bg-green" />
          ) : null}
          {chat ? chatMeta(chat, when) : [item.body, when].filter(Boolean).join(' · ')}
        </span>
        {chat ? (
          <span className="mt-1.5 line-clamp-3 border-l-2 border-grey-02 pl-2 text-breadcrumb leading-[18px] font-normal text-text">
            <Excerpt text={chat.excerpt} people={people} />
          </span>
        ) : null}
        {action ? (
          <span className="mt-2 flex">
            <span className={hubPillClassName(action.primary ? 'primary' : 'secondary')}>{action.label}</span>
          </span>
        ) : null}
      </span>
      {!item.read ? (
        <span
          data-testid="notification-unread"
          aria-label="Unread"
          className="absolute top-[18px] right-4 size-2 rounded-full bg-ctaPrimary"
        />
      ) : null}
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
  if (href.startsWith('/') && !href.startsWith('//')) {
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
