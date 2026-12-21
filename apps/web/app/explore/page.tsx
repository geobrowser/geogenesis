import * as React from 'react';

import type { Metadata } from 'next';

import { headers } from 'next/headers';
import { preload } from 'react-dom';

import { readWalletSession } from '~/core/auth/server/wallet-session';
import { debateLinkMetadata } from '~/core/debates/server/debate-link-metadata';
import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import {
  DEBATES_ONLY_PARAM,
  PUBLIC_BEST_FEED_PATH,
  PUBLIC_MIXED_BEST_FEED_PATH,
  parseExploreFeedSearch,
} from '~/core/explore/explore-feed-params';
import { leadPosterPreconnectOrigins, readLeadPosterUrls } from '~/core/explore/lead-poster-preload';
import { EXPLORE_REDESIGN_ENABLED_BY_DEFAULT } from '~/core/state/feature-flag-defaults';

import { ExplorePage } from '~/partials/explore/explore-page';
import { ExploreSidePanelContainer } from '~/partials/explore/explore-side-panel-container';

/**
 * The request the Best feed makes on mount (`fetchFeedPage`, credentials included): the CDN-cached
 * anonymous URL for a signed-out reader, the personal one for a signed-in reader. The href must
 * match the feed's own URL exactly or the browser runs the request twice. The client can't send it
 * until the whole bundle, Privy and wagmi among it, has downloaded and hydrated, about 2s into a cold load. Preloading it from the HTML starts it on
 * first parse, and the feed's own `fetch` adopts the in-flight response. Skipped when For you opens
 * the page, which asks for something else.
 */
const SIGNED_IN_BEST_FEED_PRELOAD_HREF = '/api/explore/feed?sort=best';

/**
 * GEO-3964. With the `exploreRedesign` mix on, the feed asks for debates only, a different URL (and a
 * different CDN entry); the flag's default decides which pair the document preloads.
 */
const MIXED_SIGNED_IN_BEST_FEED_PRELOAD_HREF = `/api/explore/feed?sort=best&${DEBATES_ONLY_PARAM}=1`;
const PRELOADS = EXPLORE_REDESIGN_ENABLED_BY_DEFAULT
  ? { publicHref: PUBLIC_MIXED_BEST_FEED_PATH, signedInHref: MIXED_SIGNED_IN_BEST_FEED_PRELOAD_HREF }
  : { publicHref: PUBLIC_BEST_FEED_PATH, signedInHref: SIGNED_IN_BEST_FEED_PRELOAD_HREF };

/**
 * The lead card's stills, preloaded from the document (GEO-3280). A signed-in reader's first paint
 * is the public page too, so its lead is the same card. It sits behind its own boundary so its
 * bounded read streams in after the shell and never holds it. The hrefs are the card's own `src`s,
 * so the `<img>`s take the preloaded responses.
 *
 * Elements rather than `preload()`: a hint from a boundary that resolves after the shell reaches
 * the browser only in the RSC payload, which nothing reads until the bundle has booted. A `<link>`
 * is written into the HTML, where the preload scanner sees it as soon as it arrives.
 */
async function LeadPosterPreload() {
  const hrefs = await readLeadPosterUrls(EXPLORE_REDESIGN_ENABLED_BY_DEFAULT ? 'debates' : 'all');
  // Stills the server resolved sit on the storage origin, which the page has not talked to yet; the
  // handshake overlaps the document's remaining parse. The `<img>`s are not CORS requests, so the
  // connection is the anonymous-less pool, which a bare preconnect warms.
  const origins = leadPosterPreconnectOrigins(hrefs);
  return (
    <>
      {origins.map(origin => (
        <link key={origin} rel="preconnect" href={origin} />
      ))}
      {hrefs.map((href, index) => (
        <link key={href} rel="preload" as="image" href={href} fetchPriority={index === 0 ? 'high' : 'auto'} />
      ))}
    </>
  );
}

/**
 * GEO-3966. The top bar's view keys as the request carried them, for the first render only: the client
 * reads `window.location.search` again on mount (see `useExploreFeedView`), and parses both the same way.
 */
function exploreViewSearch(params: Record<string, string | string[] | undefined>): string {
  const sp = new URLSearchParams();
  for (const key of ['tab', 'sort', 'time', 'format']) {
    const value = params[key];
    if (typeof value === 'string') sp.set(key, value);
  }
  return sp.toString();
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/**
 * The card a link opens Explore on. The debates app also takes `debate`, the parameter the app it
 * replaced used in its shared feed links.
 */
function linkedEntryId(params: Awaited<SearchParams>): string | null {
  const entry = params.entry ?? (IS_DEBATES_APP ? params.debate : undefined);
  const id = typeof entry === 'string' ? entry.replace(/-/g, '').toLowerCase() : '';
  return /^[0-9a-f]{32}$/.test(id) ? id : null;
}

/** In the debates app a debate's share link is this page, so it unfurls as the debate. */
export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  if (!IS_DEBATES_APP) return {};
  const entryId = linkedEntryId(await searchParams);
  return entryId ? debateLinkMetadata(entryId, (await headers()).get('host')) : {};
}

export default async function ExploreRoutePage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const entryEntityId = linkedEntryId(params);
  const wallet = (await readWalletSession()) ?? undefined;
  // A signed-in reader's Best request carries an identity token while interleaving is on, and a
  // preload can't send one, so the feed's fetch would ignore it and the request would run twice.
  const bestSendsIdentityToken = wallet !== undefined && process.env.NEXT_PUBLIC_FEED_INTERLEAVING_ENABLED === 'true';
  const feedSearch = exploreViewSearch(params);
  // GEO-3966: a link that names another tab, sort or format (only the `exploreRedesign` top bar writes
  // them) opens that view, so Best's page and lead stills would be fetched for nothing.
  const view = parseExploreFeedSearch(feedSearch);
  const namesOpeningView = view.tab === null && view.format === 'all' && view.sort === 'best';
  const opensOnBest =
    namesOpeningView && (entryEntityId !== null || process.env.NEXT_PUBLIC_FOR_YOU_ENABLED !== 'true');
  if (opensOnBest) {
    // Every reader gets the CDN-cached public page: a signed-in reader's feed paints from it while
    // their own page is built (`EntityFeed`'s `cdnFirstPage`), which is most of a second later.
    preload(PRELOADS.publicHref, { as: 'fetch', crossOrigin: 'use-credentials' });
    if (wallet !== undefined && !bestSendsIdentityToken) {
      preload(PRELOADS.signedInHref, { as: 'fetch', crossOrigin: 'use-credentials' });
    }
  }

  // The rail streams in behind its own boundary: nothing in it is above the fold, and awaiting it
  // here held the whole document — feed shell, CSS and JS requests — until its slowest call landed.
  return (
    <>
      <ExplorePage
        sidePanel={
          <React.Suspense fallback={null}>
            <ExploreSidePanelContainer />
          </React.Suspense>
        }
        walletAddress={wallet || null}
        entryEntityId={entryEntityId}
        feedSearch={feedSearch}
      />
      {opensOnBest && !entryEntityId ? (
        <React.Suspense fallback={null}>
          <LeadPosterPreload />
        </React.Suspense>
      ) : null}
    </>
  );
}
