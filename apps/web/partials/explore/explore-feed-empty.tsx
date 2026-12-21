'use client';

/** GEO-3966. A tab, sort or format with nothing in it (prototype `.empty`), with the way back. */
export function ExploreFeedEmpty({ onReset }: { onReset: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 py-12 text-center">
      <p className="text-browseMenu text-grey-04">No posts match this view.</p>
      <button
        type="button"
        onClick={onReset}
        data-geo-analytics-label="Explore see featured debates"
        data-geo-analytics-intent="navigate_explore"
        className="h-9 rounded-full bg-[#151515] px-4 text-[15px] font-medium text-white transition-colors hover:bg-[#333] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text"
      >
        See featured debates
      </button>
    </div>
  );
}
