# Geo Debates deployment

Deploy this repository's `apps/web` as the replacement for the existing frontend at
`debates.geobrowser.io`. It uses Genesis's graph, identity, geo-chat, and voting
services. The smaller `geo-debates` app and its Neo4j database are not the source
of truth for this build. Do not import that database or generate replacement IDs.

## Product and routes

| Surface                          | Destination                                                             |
| -------------------------------- | ----------------------------------------------------------------------- |
| Home                             | `/explore`, the redesigned feed (`docs/features/explore-redesign.md`)   |
| Debate discovery and matchmaking | `/debates`, opening the existing debates panel                          |
| Lobbies                          | `/lobbies`, opening the lobby tab; live rooms remain `/debate/:roomId`  |
| Community calls                  | `/space/:id/calls` and the existing Community tab                       |
| Space chat                       | `/space/:id/chat`, including channels and in-call chat                  |
| Topics, claims, voting, editing  | Existing `/space/:id` and `/space/:id/:entityId` pages                  |
| Separate browser                 | `/spaces/:path*` forwards to `NEXT_PUBLIC_BROWSER_ORIGIN/spaces/:path*` |

The singular `/space/` namespace stays in this app. IDs and query parameters are
preserved. The browser origin defaults to `https://browser.geobrowser.io`, the main Geo app
(`geobrowser/browser`); override it to point a preview at another deployment of it.

The debates build enables lobby hosting, space calls, and space chat by default.
Topic templates, claim voting, publishing, and editing keep their existing
behavior and permission checks. Editors and auxiliary dialogs still load on
demand. The Explore redesign (`exploreRedesign`) is on by default in this build, in
the server's first paint too; `NEXT_PUBLIC_EXPLORE_REDESIGN_DEFAULT=false` turns it
off. Governance, Docs, Root and the spaces menu of the redesign's own nav are not in
the primary navigation. Space-specific governance remains available.

The navigation copies the browser app's, so the two read as one product: its side panel
from 900px and its tab bar below (`partials/debates-panel`, used by `DebatesShell` in place
of `AppChrome`'s nav when the redesign is on). Explore, Collections, Bounties, Curators and
the spaces open the browser app in the same tab; Debates is this app's feed. The page beside
the panel is plain white, without the redesign's frame. Anything pinned to the bottom edge
must clear `--app-tab-bar-height`, which is 0 wherever the bar is not shown.

New recording shares point straight to `/explore?entry=:debateId`, which unfurls with the
debate's own title, description and image. The old app's links keep working, with dashed or
compact ids and with every campaign and share tag carried over:

| Old link                                                                               | Opens                                            |
| -------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `/debate/:id`, `/debates/:id`, `/explore?debate=`, `/?debate=`                         | Explore, with that debate first                  |
| `/debate/:id?fullscreen=true`, `&time=`, `/live?debate=&time=`                         | The debate's own page, playing from that time    |
| Any of them with an id that is not one                                                 | Explore                                          |
| `/debate?topic=&claim=` (the old app's topic and claim shares)                         | Explore; the old topics have no match here       |
| `/share?debate=`                                                                       | Explore, with that debate first                  |
| `/profile?space=`                                                                      | That space in the browser app                    |
| `/profile`, `/speaker`, `/comments`, `/full`, `/referral`, `/explore2`, `/share`       | Explore                                          |
| `/auth`                                                                                | Explore with sign-in open                        |
| `/get/:slug` (freebie links in posts and sent emails)                                  | Explore; freebies are not carried over           |
| `/landing`, `/challenge` (any case), `/challenge/apply`, `/landing/subscribe`, `/lp/*` | Explore; the campaign pages are not carried over |
| `/og/:id` (a debate's share image, in posted link previews)                            | The debate's image, or the app's own image       |
| `/og/get/:slug` (a freebie's share image)                                              | The app's own image                              |

The old app's freebie and campaign pages are not carried over, but their links land on Explore
rather than dying. `/og/:id` (`app/og/[id]/route.ts`) looks the debate up on the graph, which
knows its space, and on geo-chat together, for at most 2.5 s, then 307s to its share image; a
miss, a removed debate or a timeout gets the app's own image. It is a 404 in Genesis.

A debate in a space the reader's Explore doesn't cover has no card there, so its link goes on to the
debate's own page. If that lookup fails, the reader stays on Explore.

`/debate/:id` is ambiguous: it is also a live room's link. geo-chat gives rooms, lobbies and
one-off calls random (version 4) ids, and those open the room at once with no lookup, as do
`?via=lobby` links. Debates and call-series rooms are version 7. For a version 7 id opened from
outside the app, `proxy.ts` asks geo-chat (anonymously) and the graph together, for at most
2.5 s each, and answers old shares with a 307 so preview crawlers follow it. Either one knowing a
debate makes it a share; only an id neither knows opens the room. Navigation inside the app never
waits on it. Signed out, a version 7 id that turns out to be no lobby or call goes to Explore, never
to "Sign in".

Historical records that exist only in the old Neo4j app need a separate migration/mapping before
they can appear in the shared graph.

The terms and the site's other pages (`/terms`, `/www/*`) are served from the marketing
deployment directly, so they don't depend on which app answers at geobrowser.io.

## Build and run

Use the existing Genesis environment as the starting point. From the repository:

```sh
bun install --frozen-lockfile
bun run build:debates
bun run --cwd apps/web start:debates --port 4319
```

For local development: `bun run dev:debates --port 4319`. Output goes to
`apps/web/.next-debates`, separately from Genesis's `.next`.
Both commands first build the workspace auth package, including on a fresh checkout.

For local development against testnet, use the existing development proxy when
the API does not allow the local port:

```sh
GEO_CHAT_PROXY_TARGET=https://chat-api-testnet.geobrowser.io \
NEXT_PUBLIC_GEO_CHAT_API_BASE_URL=/geo-chat-proxy \
NEXT_PUBLIC_DEBATE_MEDIA_BASE_URL=https://chat-api-testnet.geobrowser.io \
bun run dev:debates --port 4319
```

The proxy exists only in development. Production builds need a public API origin
with the frontend origin allowed by CORS; `/api/geo-chat` is not a route in this app.

For Vercel, use this Git repository, root directory `apps/web`, framework Next.js,
and build command `bun run build:debates`. Enable access to files outside the root
directory for the monorepo workspace packages. Next's `distDir` selects the output;
do not configure this project as Vite or reuse `geo-debates`' SPA rewrite.
Set `NEXT_PUBLIC_APP_VARIANT=debates` for both build and runtime. Keep Genesis's
existing project on its usual build command with that variable unset.

## Environment and service configuration

Copy the intended Genesis deployment's service settings rather than mixing networks.

| Setting                                                      | Debates deployment value                                    |
| ------------------------------------------------------------ | ----------------------------------------------------------- |
| `NEXT_PUBLIC_APP_VARIANT`                                    | `debates`                                                   |
| `ENV_URL`                                                    | `https://debates.geobrowser.io` (preview URL on previews)   |
| `NEXT_PUBLIC_GEO_WEB_ORIGIN`                                 | `https://debates.geobrowser.io`                             |
| `NEXT_PUBLIC_BROWSER_ORIGIN`                                 | Browser app origin, default `https://browser.geobrowser.io` |
| Chain, graph API, RPC, contracts, sponsorship                | Same as the Genesis deployment being replaced               |
| Privy app and WalletConnect project                          | Same identity configuration; allow the debates origin       |
| `NEXT_PUBLIC_GEO_CHAT_API_BASE_URL`                          | Same browser-reachable geo-chat service as Genesis          |
| `GEO_CHAT_API_BASE_URL`                                      | Same server-side geo-chat service                           |
| `NEXT_PUBLIC_DEBATE_MEDIA_BASE_URL`                          | Public media origin, especially when using a local proxy    |
| `CURATOR_BACKEND_URL`                                        | Existing community-call backend                             |
| `WALLET_SESSION_SECRET`                                      | Production signing secret, required for authenticated SSR   |
| Publisher, cron, Redis, newsletter, storage, AI/chat secrets | Retain the corresponding Genesis settings                   |

geo-chat #414 adds the exact HTTPS origin to the testnet `CHAT_ALLOWED_ORIGINS`, the
deployment real users are on. Any other geo-chat deployment this build talks to needs it too.
Deploy that backend configuration before the frontend domain switch. Keep all
other existing origins. Privy, WalletConnect, calendar OAuth return-URL allowlists,
and any CSP/ingress configuration must also accept the debates origin. Authentication
cookies are host-scoped: users may need to sign in again after moving domains.

Use a geo-chat deployment with `SPACE_CALLS_ENABLED=true` and the existing scheduling,
recording, and space-chat services available. The current testnet overlay already
enables calls and recordings; the production base configuration leaves calls off.

The new frontend continues using Genesis's LiveKit and recording flows through
geo-chat. Do not point it at the old standalone app's Bun API. The checked-in
`vercel.ts` leaves scheduled jobs on Genesis and disables them for the debates
profile. To transfer those jobs, disable them on the previous deployment, then
set `GEO_DEBATES_RUN_CRON_JOBS=true` on debates and redeploy. Keep exactly one owner
for the publish and feed-warming jobs. Set the profile in Vercel's environment as
well as using the build command so Vercel evaluates this configuration correctly.

## Verification and cutover

```sh
cd apps/web
NODE_OPTIONS=--no-experimental-webstorage bun run test debates-deployment.test.ts next.config.test.ts
NODE_OPTIONS=--no-experimental-webstorage bun run test --maxWorkers=3
bun run build:debates
bunx playwright test --config playwright.debates.config.ts
```

The Node option avoids Node 26's native Web Storage overriding jsdom's storage;
it does not change application behavior. The browser smoke suite starts the built
app on port 4319, checks redirects and metadata, and exercises navigation at
desktop and mobile sizes. It performs no authenticated writes.

Before assigning the live hostname, verify in a preview with the configured services:
sign-in, a claim vote and persistence after reload, topic navigation, edit/publish,
lobby create/join, a two-device debate, calls with screen sharing, and space chat.
These require real accounts and service credentials; unit tests do not replace them.

During the first hour after cutover, the deploy owner should watch frontend 5xx,
geo-chat OPTIONS/auth failures, `wallet-session` errors, failed call/debate joins,
and recording/upload failures. Healthy signals are successful preflights, restored
sessions, loaded feeds, confirmed votes, and playable recordings. If sign-in,
voting, or calls fail broadly, restore the prior frontend domain assignment while
retaining the backend origin addition. No data/schema rollback is needed.

## Links to forward from geobrowser.io

Emails, calendar events and shares already sent name these paths on `www.geobrowser.io`. Whatever
serves that host must redirect them to the same path on `https://debates.geobrowser.io` with the
query string intact (a 307, so a later change is not cached). This build never sends any of them
back, so they cannot loop.

| Path on geobrowser.io                                                                 | Forward when                                   |
| ------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `/debate/:roomId`                                                                     | Always, with or without `?via=lobby`           |
| `/explore?modal=debates` (`modalTarget=people`, `lobby`, `requests`, `requests:<id>`) | Always                                         |
| `/explore?modal=running-late`, `cant-make-it`, `room-access`                          | Always                                         |
| `/explore?entry=:id` (also with `si=` or `utm_*`)                                     | Always                                         |
| `/space/:id?modal=availability` (also with `modalTarget`)                             | Only with that `modal`; other space pages stay |
| `/space/:id/calls` and `/space/:id/calls/:callId`                                     | Always                                         |
| `/api/community-call/ics/:spaceId/:callId`                                            | Always                                         |
| `/space/:spaceId/debates`, `/space/:spaceId/debates/:debateId/recording`              | Always; the debate-ready emails use both       |
| `/space/:spaceId/:debateId` (also with `si=` or `utm_*`)                              | When the entity is a debate, see below         |

**`/space/:spaceId/:debateId` cannot be told from any other entity by its URL alone.** What the
URL does give:

- A share says what it is. In `si=`, the second letter is the kind: `d` is a debate (`c` a claim,
  `t` a topic). The long form has `utm_content=v1:debate:…`.
- geo-chat mints debate ids as version 7 UUIDs (the 13th hex digit is `7`), so any other version is
  not a debate. Version 7 alone is not proof: other records can have such an id.
- A bare link with a version 7 id needs one lookup: the entity's types on the graph include Debate.

## Domain switch

The plan: the browser app takes `geobrowser.io` and `www.geobrowser.io`, this build stays at
`debates.geobrowser.io`, and the Genesis deployment is switched off. In this order:

1. Origins allowed first, while nothing has moved: `https://debates.geobrowser.io` in geo-chat's
   `CHAT_ALLOWED_ORIGINS` and geo-notifications' `CORS_ALLOWED_ORIGINS`, in Privy's and
   WalletConnect's allowed domains, and for calendar connections' return URL. Sign in, connect a
   calendar and connect a wallet there once. Outside geo-chat's repo, check the debate media
   bucket's CORS allows the origin for uploads and downloads, and Cloudflare Stream's allowed
   origins if that list is turned on. Upload a clip and play one there once.
2. The forwarding table above live on `geobrowser.io`, tested with a real link of each kind.
3. `debates.geobrowser.io` serves this build, not the old app. Check it with a room link, a lobby
   link, a call link and a calendar invite's `.ics` link opened there. The Privy app id must be the
   one the old app used (Geo's own app): geo-chat accepts tokens for one `PRIVY_APP_ID`, so with
   another app every geo-chat call fails, and Privy would give every reader a new account and
   embedded wallet. Upstash (`UPSTASH_REDIS_REST_*` or `KV_REST_API_*`) and `CRON_SECRET` are the
   ones Genesis uses: whichever deployment runs the Fresh-list warm-up writes the list both read.
4. New links created at the new address: geo-chat's `DEBATE_EMAIL_ACTION_URL_BASE` (email links) and
   `DEBATE_INVITE_JOIN_URL_BASE` (the join link in calendar invites), both set to
   `https://debates.geobrowser.io`. Neither is in geo-chat's `infra/` manifests today, so they need
   wiring into the deployment as well as a value; unset, both default to `https://www.geobrowser.io`.
   geo-notifications builds every link from one `GEOBROWSER_BASE_URL`, for debates and for settings
   and governance pages alike, so it moves only once the paths below have an owner, or after the two
   are split there.
   `UNSUBSCRIBE_PAGE_URL` is set separately.
5. The paths in the next table served by their new owner.
6. The domain moved to the browser app. Then `NEXT_PUBLIC_BROWSER_ORIGIN=https://www.geobrowser.io`
   here, and a redeploy: it is inlined at build time.
7. Scheduled jobs: turn them off on the Genesis deployment, then set
   `GEO_DEBATES_RUN_CRON_JOBS=true` here and redeploy. Never both at once.
8. Genesis switched off, once its logs show no traffic the table above and the one below don't cover.

### Other geobrowser.io paths in use today

Genesis answers these too. Each needs an owner before step 5, because sent emails and other
services keep asking for them. The owners are proposals.

| Path                                                                                          | Used by                                                           | Proposed owner                                                                                                                                           |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/static/*` (`geo-email-logo.png`, `favicon-64x64.png`)                                       | Images in every email sent; the URL is fixed in geo-notifications | Browser app, same files at the same paths                                                                                                                |
| `/api/email/debate-still/:debateId`                                                           | Debate images in emails                                           | Debates; redirect or rewrite, mail clients follow both                                                                                                   |
| `/unsubscribe`                                                                                | Email unsubscribe links, with a token                             | Debates (works in this build); forward with the query                                                                                                    |
| `/settings/notifications`, `/?modal=email-settings`                                           | Every email's footer                                              | Debates (both work in this build); forward                                                                                                               |
| `/space/:id/governance?proposalId=`                                                           | Governance notifications                                          | Browser app                                                                                                                                              |
| `/space/:id`, `/space/:id/:entityId`                                                          | Profiles, claims and spaces in emails and shares                  | Browser app, mapped to its `/spaces/` pages                                                                                                              |
| `/r/:id`, `/r/g/:id`                                                                          | Shared rankings and their images                                  | Debates until the browser app has rankings                                                                                                               |
| `/explore/graph/:id`                                                                          | Shared graph views                                                | Debates until the browser app has them                                                                                                                   |
| `/lens/publish`                                                                               | The Geo Lens extension, which accepts only `www.geobrowser.io`    | Debates, with `NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED=true` and an extension release that accepts the new origin; a redirect alone breaks its origin check |
| `/api/subscribe`                                                                              | The marketing site's signup form                                  | Marketing site                                                                                                                                           |
| `/`, `/terms`, `/www/*` and the marketing assets                                              | The marketing site, rewritten by Genesis                          | Browser app, with the same rewrites                                                                                                                      |
| `/early-access`, `/curator-program`, `/curator-registration`, `/ending-homelessness`, `/blog` | Campaign pages, rewritten by Genesis                              | Whoever owns each campaign, or retire them                                                                                                               |
| `/sitemap.xml`, `/robots.txt`                                                                 | Search engines                                                    | Browser app                                                                                                                                              |

This change prepares code and build output. Domain assignment, hosted secrets,
identity-provider settings, and production deployment are separate cutover actions.
