'use client';

import * as React from 'react';

import { useAtomValue } from 'jotai';

import { useDebatesHub } from '~/core/debates/matchmaking/use-debates-hub';
import { useAnyModalOpen } from '~/core/hooks/use-any-modal-open';
import { useDismissedNotice } from '~/core/hooks/use-dismissed-notice';
import { isChatOpenAtom } from '~/core/state/chat-store';
import { useFeatureFlag } from '~/core/state/feature-flags';
import { useLocalVoteCount } from '~/core/state/local-votes';
import { useSaveVotesPrompt } from '~/core/state/save-votes-prompt';
import { usePrivy } from '~/core/wallet/auth-hooks';

import { ClientOnly } from '~/design-system/client-only';

import { useIsEmailCaptureShowing } from './email-capture-presence';
import { DEBATE_ORDINAL_ATTRIBUTE } from './explore-debate-ordinal';
import { entitySidePanelAtom } from '~/atoms';

/** The prompt comes up once this debate starts to come into view. */
const TRIGGER_DEBATE_ORDINAL = 4;

/** Per tab, not for good (GEO-3963 decision B7): a reader who closed it today may want it next visit. */
const DISMISSED_KEY = 'exploreSaveToGeoDismissed';

/** The email capture card's notice id; while it can still ask a signed-out reader, it has the corner. */
const EMAIL_CAPTURE_ID = 'exploreEmailCapture';

const ASSET = '/explore-save-to-geo';

/** The Chrome Web Store page. Unset on a deployment, the prompt never renders. */
function installUrl(): string | null {
  const url = process.env.NEXT_PUBLIC_GEO_LENS_INSTALL_URL?.trim();
  return url ? url : null;
}

type UserAgentData = { brands?: ReadonlyArray<{ brand: string }>; mobile?: boolean };

/**
 * Desktop Chrome and the browsers built on it (Edge, Brave, Arc, Opera), which install from the
 * Chrome Web Store. Firefox and Safari can't, and phones can't run extensions at all.
 */
export function isChromiumDesktop(
  nav: Navigator | undefined = typeof navigator === 'undefined' ? undefined : navigator
) {
  if (!nav) return false;
  const data = (nav as Navigator & { userAgentData?: UserAgentData }).userAgentData;
  if (data?.brands && data.brands.length > 0) {
    return data.mobile !== true && data.brands.some(entry => entry.brand === 'Chromium');
  }
  // Older Chromium and non-secure origins have no `userAgentData`.
  const ua = nav.userAgent;
  return /\b(?:Chrome|Chromium)\//.test(ua) && !/Mobile|Android|CriOS|EdgiOS/.test(ua);
}

function readDismissed() {
  try {
    return window.sessionStorage.getItem(DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeDismissed() {
  try {
    window.sessionStorage.setItem(DISMISSED_KEY, '1');
  } catch {
    /* Storage blocked: it still closes for this page. */
  }
}

/** The first drawn debate at or past the trigger. A debate left out of the feed has no stamp. */
function triggerDebate(): Element | null {
  let found: Element | null = null;
  let foundOrdinal = Infinity;
  for (const element of document.querySelectorAll(`[${DEBATE_ORDINAL_ATTRIBUTE}]`)) {
    const ordinal = Number(element.getAttribute(DEBATE_ORDINAL_ATTRIBUTE));
    if (ordinal >= TRIGGER_DEBATE_ORDINAL && ordinal < foundOrdinal) {
      found = element;
      foundOrdinal = ordinal;
    }
  }
  return found;
}

/**
 * Whether the reader is past the trigger: set once the fourth debate's top comes up past the bottom
 * of the screen, cleared only back at the very top (the prototype's rule), so scrolling up a little
 * does not flicker it. Checked on mount too, for a restored scroll position that fires no scroll.
 */
function usePastTrigger(enabled: boolean) {
  const [past, setPast] = React.useState(false);

  React.useEffect(() => {
    if (!enabled) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (window.scrollY <= 1) {
        setPast(false);
        return;
      }
      const target = triggerDebate();
      if (target && target.getBoundingClientRect().top < window.innerHeight) setPast(true);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [enabled]);

  return enabled && past;
}

/**
 * "Save to Geo": a corner card pointing desktop Chrome readers at the Geo Lens extension once they
 * have scrolled to the fourth debate on Explore (GEO-3972). The same kind of corner prompt as
 * `ExploreEmailCapturePopup`, and it follows that card's rules for standing aside.
 *
 * Renders nothing until `NEXT_PUBLIC_GEO_LENS_INSTALL_URL` is set, and nothing with the
 * `exploreRedesign` flag off.
 */
export function ExploreSaveToGeoPrompt() {
  const url = installUrl();
  if (!url) return null;
  return (
    <ClientOnly>
      <SaveToGeoPrompt url={url} />
    </ClientOnly>
  );
}

function SaveToGeoPrompt({ url }: { url: string }) {
  const redesign = useFeatureFlag('exploreRedesign');
  const [dismissed, setDismissed] = React.useState(readDismissed);
  const [supported] = React.useState(() => isChromiumDesktop());

  const { ready, authenticated, isModalOpen } = usePrivy();
  const isChatOpen = useAtomValue(isChatOpenAtom);
  const { isOpen: isDebatesHubOpen } = useDebatesHub();
  const entitySidePanelTarget = useAtomValue(entitySidePanelAtom);
  const isEmailCaptureShowing = useIsEmailCaptureShowing();
  const { dismissed: emailCaptureDismissed } = useDismissedNotice(EMAIL_CAPTURE_ID);
  const hasLocalVotes = useLocalVoteCount() > 0;
  const saveVotesReason = useSaveVotesPrompt();

  const eligible = redesign && supported && !dismissed;
  const past = usePastTrigger(eligible);
  const isAnyModalOpen = useAnyModalOpen(past);

  if (!past || !ready) return null;

  // The corner is shared. A signed-out reader who hasn't closed the email card is still owed it (it
  // skips readers with votes on this device, who get the save-votes sheet instead), and the sheet
  // has the corner whenever it is asking. Whichever comes first, this never stacks on them.
  if (!authenticated) {
    if (!emailCaptureDismissed && !hasLocalVotes) return null;
    if (saveVotesReason !== null) return null;
  }
  if (isEmailCaptureShowing) return null;
  // Anything the reader opened owns the screen until they close it; see `email-capture-popup.tsx`.
  if (isModalOpen || isChatOpen || isDebatesHubOpen || entitySidePanelTarget !== null || isAnyModalOpen) return null;

  const dismiss = () => {
    writeDismissed();
    setDismissed(true);
  };

  return (
    <aside
      aria-labelledby="save-to-geo-title"
      onKeyDown={event => {
        if (event.key === 'Escape') dismiss();
      }}
      // `z-1101` like the email card, one above the chat launcher that shares this corner. Desktop
      // only: phones can't install extensions.
      className="fixed right-4 bottom-[max(calc(22px+var(--app-tab-bar-height,0px)),env(safe-area-inset-bottom))] z-1101 w-[320px] max-w-[calc(100%-24px)] animate-rise-in rounded-[24px] border border-[#e1e1e1] bg-white px-[18px] py-5 text-text shadow-[0_4px_12px_#00000008,0_12px_32px_#0000000e] motion-reduce:animate-fade-in md:hidden"
    >
      <img src={`${ASSET}/mark.svg`} alt="" width={20} height={20} className="block size-5" />
      <h2
        id="save-to-geo-title"
        className="mt-[10px] text-[17px] leading-[1.2] font-[560] tracking-[-0.65px] text-[#151515]"
      >
        Save to Geo
      </h2>
      <p className="mt-1 mb-[10px] max-w-[calc(100%-88px)] text-[12px] leading-[1.4] text-[#686868]">
        from anywhere across the web
      </p>
      <a
        href={url}
        target="_blank"
        rel="noopener"
        data-geo-analytics-label="Get the extension"
        data-geo-analytics-intent="install_extension"
        className="inline-flex min-h-[30px] items-center gap-1.5 rounded-[24px] bg-[#141414] py-[5px] pr-[10px] pl-2 text-[12px] font-[550] tracking-[-0.2px] text-white hover:bg-[#333]"
      >
        <ChromeLogo />
        Get the extension
      </a>
      <picture
        aria-hidden
        className="pointer-events-none absolute top-[53%] right-[26px] w-[78px] -translate-y-[44%] [mask-image:linear-gradient(#000_63%,transparent_99%)]"
      >
        <source media="(prefers-reduced-motion: no-preference)" srcSet={`${ASSET}/lens-flag-wave.webp`} />
        <img src={`${ASSET}/lens-flag.webp`} width={219} height={272} alt="" className="block h-auto w-full" />
      </picture>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss Geo Lens promotion"
        data-geo-analytics-label="Dismiss Save to Geo"
        data-geo-analytics-intent="dismiss"
        className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-[radial-gradient(circle_closest-side,#f1f1f1_64%,transparent_67%)] text-[#656565] hover:bg-[radial-gradient(circle_closest-side,#e8e8e8_64%,transparent_67%)] hover:text-[#151515]"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          aria-hidden
        >
          <path d="m3 3 10 10M13 3 3 13" />
        </svg>
      </button>
    </aside>
  );
}

/** The prototype's drawn Chrome mark: three-color ring, blue center with a white rim. */
function ChromeLogo() {
  return (
    <span
      aria-hidden
      className="relative size-4 flex-none rounded-full bg-[conic-gradient(from_-32deg,#ea4335_0_119deg,#fbbc04_119deg_239deg,#34a853_239deg_360deg)]"
    >
      <span className="absolute inset-1 rounded-full border border-white bg-[#4285f4]" />
    </span>
  );
}
