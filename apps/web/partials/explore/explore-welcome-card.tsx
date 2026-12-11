'use client';

import * as React from 'react';

import { EXPLORE_WELCOME_NOTICE_ID } from '~/core/explore/explore-welcome';
import { useDismissedNotice } from '~/core/hooks/use-dismissed-notice';

import { GeoLogoLarge } from '~/design-system/icons/geo-logo-large';

import { useFirstMediaPainted } from './first-media-painted';

/** The card fades out (prototype: 170ms ease-out, 10px up) while the feed below rises into its place (310ms). */
const FADE_OUT = { duration: 170, easing: 'ease-out' } as const;
const COLLAPSE = { duration: 310, easing: 'cubic-bezier(.25,.75,.25,1)' } as const;

type AnnouncementProps = {
  /** The id its dismissal is stored under in `dismissedNotices`. */
  id: string;
  /** The close button's accessible name. */
  closeLabel: string;
  analyticsLabel: string;
  labelledBy: string;
  /** Drawn behind the copy, clipped to the card. */
  art?: React.ReactNode;
  children: React.ReactNode;
};

/**
 * GEO-3971. A one-time card at the top of the Explore feed (redesign only): white, 24px corners, a
 * round close button. The welcome is the first; later announcements reuse the shell with their own
 * id, so each is dismissed on its own.
 *
 * Rendered on the server, not behind `ClientOnly`: `dismissedNotices` is only read after mount, so a
 * reader who has closed the card is hidden by CSS from first paint instead (see
 * `EXPLORE_WELCOME_DISMISSED_SCRIPT`), and a first-time reader gets it without a layout shift.
 */
export function ExploreAnnouncementCard({
  id,
  closeLabel,
  analyticsLabel,
  labelledBy,
  art,
  children,
}: AnnouncementProps) {
  const { dismissed, remember } = useDismissedNotice(id);
  const [leaving, setLeaving] = React.useState(false);
  const ref = React.useRef<HTMLElement>(null);

  if (dismissed && !leaving) return null;

  const dismiss = () => {
    const card = ref.current;
    if (!card || leaving) return;
    if (card.contains(document.activeElement)) focusPast(card);
    remember();
    if (prefersReducedMotion() || typeof card.animate !== 'function' || card.offsetHeight === 0) return;

    // Stay mounted while it leaves; `remember` has already recorded the dismissal, so a reader who
    // navigates away mid-animation still never sees it again.
    setLeaving(true);
    card.inert = true;
    const { marginBottom } = getComputedStyle(card);
    card.animate(
      [
        { opacity: 1, transform: 'translateY(0)' },
        { opacity: 0, transform: 'translateY(-10px)' },
      ],
      { ...FADE_OUT, fill: 'forwards' }
    );
    const collapse = card.animate(
      [
        { height: `${card.offsetHeight}px`, marginBottom },
        { height: '0px', marginBottom: '0px' },
      ],
      { ...COLLAPSE, fill: 'forwards' }
    );
    const done = () => setLeaving(false);
    collapse.finished.then(done, done);
  };

  return (
    <section
      ref={ref}
      aria-labelledby={labelledBy}
      data-explore-announcement={id}
      className="@container relative mb-6 min-w-0 overflow-hidden rounded-[24px] md:mb-[18px]"
    >
      <div className="explore-welcome-surface relative isolate overflow-hidden rounded-[inherit] border border-[#ececec] bg-white">
        {art}
        {children}
        <button
          type="button"
          onClick={dismiss}
          aria-label={closeLabel}
          data-geo-analytics-label={analyticsLabel}
          className="absolute top-[15px] right-[15px] z-2 grid size-9 place-items-center rounded-full bg-[rgb(25_25_25/27%)] text-white backdrop-blur-[7px] transition-[background-color,transform] duration-150 ease-out hover:bg-[rgb(25_25_25/46%)] active:scale-[.94] motion-reduce:transition-none @max-[420px]:top-2.5 @max-[420px]:right-2.5 pointer-coarse:after:absolute pointer-coarse:after:-inset-1 pointer-coarse:after:content-['']"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            aria-hidden
            className="size-5"
          >
            <path d="m5 5 14 14M19 5 5 19" />
          </svg>
        </button>
      </div>
    </section>
  );
}

/**
 * "Welcome to geo!" over two rings of debaters' portraits turning slowly (welcome.css in the
 * prototype). Each ring is one composited image (public/explore-welcome), not a node per portrait;
 * with reduced motion they stand still. The images are lazy so a reader who closed the card, hidden
 * by CSS until the dismissed list is read, never downloads them.
 */
export function ExploreWelcomeCard() {
  return (
    <ExploreAnnouncementCard
      id={EXPLORE_WELCOME_NOTICE_ID}
      closeLabel="Dismiss welcome card"
      analyticsLabel="Dismiss welcome card"
      labelledBy="explore-welcome-title"
      art={<WelcomeOrbits />}
    >
      <div className="pointer-events-none relative z-1 grid justify-items-center px-5 pt-8 pb-[29px] text-center @max-[420px]:px-[38px] @max-[420px]:py-6">
        <span
          aria-hidden
          className="mx-auto mb-[17px] block w-[54px] @max-[420px]:mb-[13px] @max-[420px]:w-[46px] [&>svg]:h-auto [&>svg]:w-full"
        >
          <GeoLogoLarge />
        </span>
        <h2
          id="explore-welcome-title"
          className="text-[22px] leading-[27px] font-semibold tracking-[-0.8px] text-text @max-[420px]:text-[20px] @max-[420px]:leading-[25px]"
        >
          Welcome to geo!
        </h2>
        {/* The prototype's 14px is Geist; Calibre at 14px reads about a sixth smaller (x-height 6.2 vs
            7.4px) and fits the phone card on one line where the prototype wraps to two. 16px on the
            phone card brings it back to the prototype's size and two lines, at its 21px leading. */}
        <p className="mt-[3px] text-[14px] leading-[21px] text-balance text-[#575757] @max-[420px]:text-[16px]">
          <span className="inline-block">Watch a debate.</span> <span className="inline-block">Agree or disagree?</span>{' '}
          <span className="inline-block">Cast your vote.</span>
        </p>
      </div>
    </ExploreAnnouncementCard>
  );
}

function WelcomeOrbits() {
  const ref = React.useRef<HTMLDivElement>(null);
  // Decorative, so they wait for the lead card's stills rather than share their connection.
  const showRings = useFirstMediaPainted();

  // Turn only while the card is on screen. The motion itself is a CSS animation, off under
  // `prefers-reduced-motion` (styles.css).
  React.useEffect(() => {
    const orbits = ref.current;
    if (!orbits || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      orbits.toggleAttribute('data-orbiting', entry?.isIntersecting ?? false);
    });
    observer.observe(orbits);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={ref} aria-hidden className="explore-welcome-orbits">
      <div className="explore-welcome-ring" data-ring="inner">
        {showRings ? <img src="/explore-welcome/ring-inner.webp" alt="" loading="lazy" decoding="async" /> : null}
      </div>
      <div className="explore-welcome-ring" data-ring="outer">
        {showRings ? <img src="/explore-welcome/ring-outer.webp" alt="" loading="lazy" decoding="async" /> : null}
      </div>
    </div>
  );
}

function prefersReducedMotion() {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Hands focus to the feed it sat above, as the prototype does, rather than dropping it to `<body>`. */
function focusPast(card: HTMLElement) {
  const main = card.closest('main');
  if (!main) return;
  if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
  main.focus({ preventScroll: true });
}
