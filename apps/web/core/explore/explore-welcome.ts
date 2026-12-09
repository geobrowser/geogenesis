/**
 * GEO-3971. The Explore welcome card's dismissal, shared by the card and the root layout's script.
 *
 * The id is the one the old welcome banner (`explore-welcome-banner.tsx`) has always stored in
 * `dismissedNotices`, so anyone who closed the banner never sees the card either. It keeps its
 * `Curator` suffix for that reason: changing it would show the welcome again to everyone who has
 * closed it. The old banner holds the same literal and goes away when the redesign launches.
 */
export const EXPLORE_WELCOME_NOTICE_ID = 'exploreWelcomeCurator';

/** The storage key of `dismissedNoticesAtom` (`atomWithStorage`, so its value is a JSON array). */
const DISMISSED_NOTICES_STORAGE_KEY = 'dismissedNotices';

/** Set on `<html>` before first paint when the welcome card has been dismissed. */
export const EXPLORE_WELCOME_DISMISSED_ATTRIBUTE = 'data-explore-welcome-dismissed';

/**
 * Inline in the root layout's `<head>`, so it runs at parse time, before the card can paint: the
 * dismissed list lives in localStorage, which React only reads after mount, and without this a
 * reader who closed the card would see it flash in and collapse on every visit. It sits in the root
 * layout rather than the Explore page so it has run before any client navigation into Explore.
 * Kept to plain ES5.
 */
export const EXPLORE_WELCOME_DISMISSED_SCRIPT = `(function(){try{var v=JSON.parse(localStorage.getItem('${DISMISSED_NOTICES_STORAGE_KEY}'));if(Array.isArray(v)&&v.indexOf('${EXPLORE_WELCOME_NOTICE_ID}')!==-1)document.documentElement.setAttribute('${EXPLORE_WELCOME_DISMISSED_ATTRIBUTE}','')}catch(e){}})();`;
