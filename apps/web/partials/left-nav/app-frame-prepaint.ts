import { EXPLORE_REDESIGN_ENABLED_BY_DEFAULT } from '~/core/state/feature-flag-defaults';

/**
 * GEO-3965. Runs inline in the layout's head, before the body paints, and marks `<html>` when
 * `exploreRedesign` is effectively on: the stored value, else the default, as `normalizeFeatureFlags`
 * reads it. The frame's pending CSS (app-frame.tsx) and the redesign's lazy chunks key on the mark.
 */
export const EXPLORE_REDESIGN_ATTRIBUTE = 'data-explore-redesign';
/** A stored override that differs from the default: the server's HTML is the other version. */
export const EXPLORE_REDESIGN_SWAP_ATTRIBUTE = 'data-explore-redesign-swap';

export function explorePrepaintScript(enabledByDefault: boolean): string {
  return `(function(){var v=null;try{v=JSON.parse(localStorage.getItem('geo:feature-flags'))}catch(e){}var on=v&&v.exploreRedesign!=null?v.exploreRedesign===true:${enabledByDefault};if(on)document.documentElement.setAttribute('${EXPLORE_REDESIGN_ATTRIBUTE}','');if(on!==${enabledByDefault})document.documentElement.setAttribute('${EXPLORE_REDESIGN_SWAP_ATTRIBUTE}','')})();`;
}

export const EXPLORE_REDESIGN_PREPAINT_SCRIPT = explorePrepaintScript(EXPLORE_REDESIGN_ENABLED_BY_DEFAULT);
