import { SpaceGallerySkeleton } from '~/core/templates/space-app';

const TAB_WIDTHS = ['w-16', 'w-24', 'w-20', 'w-20', 'w-28', 'w-32', 'w-20'];

/** The Travel home's header, tabs and first shelves, in grey, while the route loads. */
export function TravelHomeSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading Travel" className="min-h-screen bg-bg pb-20">
      <header className="border-b border-divider bg-white">
        <div className="mx-auto max-w-[1200px] px-6 pt-6 pb-0 mobile:px-4">
          <div className="flex items-end justify-between gap-6 lg:flex-col lg:items-stretch lg:gap-4">
            <h1 className="m-0 text-[34px] leading-[1.1] font-semibold tracking-[-0.025em] text-text mobile:text-[28px]">
              Travel
            </h1>
            <div className="h-10 w-[320px] animate-pulse rounded-full bg-grey-01 lg:w-full" />
          </div>
          <div className="mt-5 flex items-center gap-4 pb-3">
            {TAB_WIDTHS.map((width, idx) => (
              <div key={idx} className={`h-4 ${width} animate-pulse rounded bg-grey-01`} />
            ))}
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[1200px] space-y-9 px-6 pt-7 mobile:px-4">
        <SpaceGallerySkeleton />
        <SpaceGallerySkeleton />
      </main>
    </div>
  );
}
