import * as React from 'react';

import cx from 'classnames';

import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import type { SaveVotesPressReason } from '~/core/state/save-votes-prompt';
import { NavUtils } from '~/core/utils/utils';

import { GeoMark } from '~/design-system/icons/geo-mark';
import { PrefetchLink as Link } from '~/design-system/prefetch-link';

/**
 * The Geo lockup shared by the mobile Explore navbar and the fullscreen debate bar. `size="nav"` is
 * the left nav's smaller mark: the prototype draws it 55x16 (`.brand img { width: 55px }`), 0.8x the
 * default 20px mark and 26px word.
 */
export function MobileNavbarBrand({
  placement,
  size = 'default',
}: {
  placement: SaveVotesPressReason;
  size?: 'default' | 'nav';
}) {
  const nav = size === 'nav';
  return (
    <Link
      href={NavUtils.toExplore()}
      aria-label={IS_DEBATES_APP ? 'Geo Debates' : 'Geo'}
      data-geo-analytics-label={placement === 'debate_feed_bar' ? 'Debate feed bar Geo logo' : 'Geo logo'}
      data-geo-analytics-intent="navigate_explore"
      className={cx('-ml-1 flex h-11 items-center px-1 text-text', nav ? 'gap-[5px]' : 'gap-1.5')}
    >
      <span aria-hidden className="flex">
        <GeoMark size={nav ? 16 : 20} />
      </span>
      <span
        data-geo-brand-word
        className={cx('font-[family-name:var(--font-geist-medium)] leading-none', nav ? 'text-[21px]' : 'text-[26px]')}
      >
        {IS_DEBATES_APP ? 'Debates' : 'Geo'}
      </span>
    </Link>
  );
}
