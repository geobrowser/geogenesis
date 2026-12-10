/**
 * GEO-3965. `exploreRedesign` is read from localStorage, so the server renders Explore without the
 * frame (`APP_FRAME_COLUMN_CLASS`), and the frame only arrived after hydration. That moved the page
 * column 4px down on phones after first paint (CLS 0.047 on load).
 *
 * This script runs inline in the layout's head, before any of the body paints. When the stored flag
 * is on, it marks `<html>`, and `APP_FRAME_COLUMN_PENDING_CLASS` (app-frame.tsx) draws the frame from
 * that mark until React has read the flag. It is a separate module because app-frame.tsx is a client
 * module, and the server layout can't read a string from one.
 *
 * The storage key is `featureFlagsStorageKey` and the `=== true` matches the flag's `false` default
 * (app-frame-prepaint.test.ts checks both). Once the default flips to on, the server renders the frame
 * itself and this mark is not needed.
 */
export const EXPLORE_REDESIGN_ATTRIBUTE = 'data-explore-redesign';

export const EXPLORE_REDESIGN_PREPAINT_SCRIPT = `(function(){try{var v=JSON.parse(localStorage.getItem('geo:feature-flags'));if(v&&v.exploreRedesign===true)document.documentElement.setAttribute('${EXPLORE_REDESIGN_ATTRIBUTE}','')}catch(e){}})();`;
