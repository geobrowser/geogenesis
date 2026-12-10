import * as React from 'react';

import type { ExploreCardLook } from './explore-card-shell';

/**
 * The explore look's cards are framed boxes, so they stand in a column with the prototype's gap
 * between them (24px, 18px on phones). Today's cards are rows divided by their own rules and get no
 * wrapper at all, so nothing about their DOM changes.
 */
export function ExploreCardColumn({ look, children }: { look: ExploreCardLook; children: React.ReactNode }) {
  if (look !== 'explore') return <>{children}</>;
  return (
    <div data-explore-card-column="" className="flex flex-col gap-6 md:gap-[18px]">
      {children}
    </div>
  );
}
