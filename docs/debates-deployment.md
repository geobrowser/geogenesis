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

New recording shares point straight to `/explore?entry=:debateId`. Existing
`/debates/:debateId` links redirect there. The old `/debate/:id` shape is ambiguous:
published Debate entities open in Explore; other IDs keep their live-room behavior.
Explicit `?via=lobby` links skip the graph lookup. A bounded graph failure leaves
room access available. Historical records that exist only in the old Neo4j app
need a separate migration/mapping before they can appear in the shared graph.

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

The companion geo-chat branch `feat/debates-web-origin` adds the exact HTTPS origin
to the default, production, testnet, and smoke CORS allowlists and tests preflights.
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

This change prepares code and build output. Domain assignment, hosted secrets,
identity-provider settings, and production deployment are separate cutover actions.
