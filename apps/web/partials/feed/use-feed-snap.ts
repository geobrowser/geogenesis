'use client';

import * as React from 'react';

import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { useMediaQuery } from '~/core/hooks/use-media-query';

import { feedHeadHeightCss } from './feed-head-height';

/** Touch screens: where a swipe that stops short of the next card should spring back to this one. */
export const FEED_SNAP_POINTER_QUERY = '(pointer: coarse)';

/**
 * Explore scrolls a card at a time (GEO-3867), as the debates app's feed does
 * (debates-react-native `feedSnap.web.ts`): each card comes to rest in the middle of what the navbar
 * leaves showing, and a swipe, a wheel gesture or a key press stops at the next card rather than
 * flying past several. One card in the middle at a time is also what lets one of them play.
 *
 * The page scrolls the window, so the snap is set on the document while the feed is mounted and
 * taken off when it leaves. The body snaps by its top so the header and filters above the first
 * card stay reachable, and the end of the list (`FEED_SNAP_END_CLASS_NAME`) by its bottom so the
 * loader and "Could not load more" are.
 *
 * Only on a touch screen (`FEED_SNAP_POINTER_QUERY`). With a mouse wheel or a trackpad, cards almost
 * a viewport tall put the next stop ~750px away, so a mandatory snap undoes every gesture shorter
 * than half of that and the page feels stuck. There the page scrolls freely, and the feed's player
 * (`elect()` in `feed-playing-card.ts`) still plays only the card nearest the middle. The cards'
 * `snap-*` classes do nothing on a page with no snap type.
 *
 * The top padding is the head the cards rest under: `--app-head-height` where the feed is (`anchor`),
 * which Explore's redesign sets to its own sticky head (60px under the frame's gutter on phones), and
 * which is the navbar's 44px everywhere else. Read again when the window resizes, as the head does.
 */
export function useFeedSnap(enabled: boolean, anchor?: React.RefObject<HTMLElement | null>) {
  const coarsePointer = useMediaQuery(FEED_SNAP_POINTER_QUERY);
  const snap = enabled && coarsePointer;
  React.useEffect(() => {
    if (!snap) return;
    const root = document.documentElement;
    const body = document.body;
    const previous = {
      type: root.style.scrollSnapType,
      paddingTop: root.style.scrollPaddingTop,
      paddingBottom: root.style.scrollPaddingBottom,
      bodyAlign: body.style.scrollSnapAlign,
    };
    // Only read where it is used: the read forces a layout, which alone changes the jump described below.
    const keepTop = IS_DEBATES_APP && window.scrollY === 0;
    root.style.scrollSnapType = 'y mandatory';
    const setPaddingTop = () => {
      root.style.scrollPaddingTop = feedHeadHeightCss(anchor?.current);
    };
    setPaddingTop();
    window.addEventListener('resize', setPaddingTop);
    // Above the floating bars (the flow bar's pill, the upload banner); see `app-bottom-inset.ts`.
    root.style.scrollPaddingBottom = 'var(--app-bottom-inset, 0px)';
    body.style.scrollSnapAlign = 'start';
    // Chrome answers a new snap type by jumping to the first card, past the debates app's top row.
    if (keepTop) window.scrollTo(0, 0);
    return () => {
      window.removeEventListener('resize', setPaddingTop);
      root.style.scrollSnapType = previous.type;
      root.style.scrollPaddingTop = previous.paddingTop;
      root.style.scrollPaddingBottom = previous.paddingBottom;
      body.style.scrollSnapAlign = previous.bodyAlign;
    };
  }, [snap, anchor]);
}

/** On each card's slot: rest in the middle, and never be scrolled past in one gesture. */
export const FEED_SNAP_ITEM_CLASS_NAME = 'snap-center snap-always';

/** On the end of the list, so what follows the last card can be scrolled to. */
export const FEED_SNAP_END_CLASS_NAME = 'snap-end';

/**
 * On an explore-look debate's slot (GEO-3967): rest by its top, a column gap (24px, 18px on phones)
 * under the navbar's scroll padding, and never be scrolled past in one gesture.
 */
export const EXPLORE_DEBATE_SNAP_CLASS_NAME = 'snap-start snap-always scroll-mt-6 md:scroll-mt-[18px]';

/**
 * On an explore-look claim, topic or past call (GEO-3967): rest by its top with the debate's gap under
 * the navbar, but let a fast swipe pass it. Without a stop, a mandatory snap could never rest on a
 * call that a tall debate above pushes mostly off screen on desktop; without the gap, a claim or topic
 * rested flush under the head while a debate rested 24px below it.
 */
export const EXPLORE_INTERLEAVED_SNAP_CLASS_NAME = 'snap-start scroll-mt-6 md:scroll-mt-[18px]';
