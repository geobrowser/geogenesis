import * as React from 'react';

import type { ExploreCardLook } from './explore-card-shell';

/** The explore look's framed cards stand in a gapped column; other looks get no wrapper. */
export function ExploreCardColumn({ look, children }: { look: ExploreCardLook; children: React.ReactNode }) {
  if (look !== 'explore') return <>{children}</>;
  return (
    <div data-explore-card-column="" className="flex flex-col gap-6 md:gap-[18px]">
      {children}
    </div>
  );
}
