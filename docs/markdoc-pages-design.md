# Markdoc pages in apps/web: design (first real-app version)

Goal: create, edit and view an agent-style Markdoc page (GEO-3937 prototype) on a real Geo entity, locally. No publishing.

Lab sources ported: `geo-pages-lab/lab-base` (kit, runtime, geo client: newest, includes kit v3 + `Provenance plain`), `geo-pages-lab/fmt-markdoc/src/markdoc` (compiler, links, validator).

## 1. Storage

How content is stored today:
- A page's blocks are `BLOCKS` relations from the entity to block entities (`core/state/editor/use-blocks.ts`). Each block entity is typed (`TEXT_BLOCK`, `DATA_BLOCK`, `IMAGE_TYPE`, `VIDEO_TYPE`, ranking) and text blocks keep markdown in `MARKDOWN_CONTENT` (`text-entity.ts`).
- Blocks are TipTap nodes. `use-editor.tsx` diffs the editor JSON on every update and writes block entities, `BLOCKS` relations, positions and values with `storage.*` (local store, `core/sync/use-mutate`). Publishing later turns the local store into ops.
- Entity values are plain `storage.values.set({ entity, property, spaceId, value })`, shown in the properties sheet.

**(a) New block type** (a "Page block" entity in the `BLOCKS` list, source in a value):
- + Sits next to text/data blocks, reorderable, one entity can mix prose blocks and a page.
- − Needs a new TipTap node, new cases in `use-editor.tsx` (`renderableType`, block type, persistence), `use-editor-blocks.ts`, clipboard (`block-clipboard.ts`) and reorder. Every unknown block type falls through to the text path in `use-editor-blocks.ts` (`markdownStr = MARKDOWN_CONTENT`), so older clients mis-render it unless the source uses a separate property.
- − A page is a whole document (bands, hero, a single References block at the end). Inside a block column, full-width bands and "one references block per page" stop making sense, and two page blocks on one entity would each want their own References.

**(b) Source property on the entity** (the entity *is* the page):
- + One value write: `storage.values.set` on the entity in its space. No TipTap, no block graph, nothing to break in the editor. Diffs line by line in proposals like any text value.
- + Matches the GEO-3937 direction ("store the source on a Page entity, turn links into relations so linked entities show backlinks").
- + Old clients just show a long text value in the properties sheet; nothing mis-renders.
- − Only one page per entity, rendered in a fixed slot (above the block editor). Fine for "agent-style page" entities.

**Recommendation: (b).** New ontology ids, defined once in `core/pages/ids.ts` as constants generated with `IdUtils.generate()` and marked "local only, not published":
- `PAGE_SOURCE_PROPERTY` "Page source" (Text). The entity has a page iff it has a non-empty value for it in the current space.
- No new type yet. `SystemIds.PAGE_TYPE` already means "space tab page" (`editable-tab-group.tsx`, `personal-post-flow.ts`), so reusing it would conflate. A "Markdoc page" type can come when pages get their own create flow.

Local-only handling: the value is written with `property: { id: PAGE_SOURCE_PROPERTY, name: 'Page source', dataType: 'TEXT' }`, so the store needs no remote property. The first time a page is added I also write the property's own entity locally (Name, `Types -> Property`, data type Text), as `core/blocks/ranking/ensure-ranking-type.ts` does for its type. Then the local edit is self-consistent if Bryan ever reviews and publishes it, and nothing is sent anywhere by this work. The properties sheet hides `PAGE_SOURCE_PROPERTY` (the page section is its editor).

## 2. Rendering

Folder layout (non-React logic in `core`, React in `partials`, matching the app):

```
apps/web/core/pages/
  ids.ts                      local ontology ids
  graph-ref.ts                graph:// parser for all link kinds (section 3)
  markdoc/                    compile.ts, links.ts, validate.ts, didyoumean.ts   (from fmt-markdoc)
  runtime/                    schema.ts, validate.ts, refs.ts, provenance.ts, stance.ts,
                              ambiguity.ts, textcheck.ts, expr.ts                 (from lab-base)
  geo/                        client.ts, fields.ts, ids.ts, types.ts, fixtures.ts (lab client, new transport)
  fixtures/t1..t8.mdoc        eval-r2 Markdoc pages, used by tests
apps/web/partials/pages/
  kit/                        layout, text, links, cards, numbers, data, Chart, Graph, Markdown,
                              registry, context, ErrorBoundary, format + page-kit.css
  render-page.tsx             RenderPage (from runtime/RenderPage.tsx)
  page-section.tsx            entity-page slot: view, or editor + preview in edit mode
  page-source-editor.tsx      source textarea, validation list
```

**Data access.** The lab client is ~640 lines of GraphQL selections plus row shaping (`toRow`, `runQuery`, `getClaim`, `getFact`, `searchEntities`) that the kit and validator depend on. I keep its selections and shaping, and replace only its transport (`gql()`):
- Endpoint: `getConfig().api` (same testnet API the lab used, same schema), not the lab's hard-coded URL.
- Requests go through `graphql-request` (what `core/io/graphql-client.ts` uses) with the app's request-id headers and a timeout.
- Cache: the module-level `Map` becomes the app's React Query client (`queryClient.fetchQuery` with a `['pages', query, variables]` key and a few minutes' staleTime). Page renders, hover cards and the validator share one cache, and it is cleared with the rest of the app's cache.
- Not moving to codegen'd `TypedDocumentNode`s in v1: the lab's selections are dynamic strings (filters built per query). Moving them into `query-fragments.tsx` + codegen is a follow-up once the shape settles.

**Client vs server.** v1 renders on the client. The source is a value in the local store (edits must show immediately), the kit uses hooks, hover cards, sliders and lazy charts. The whole `partials/pages` tree loads with `next/dynamic` from `page-section.tsx`, only when the entity has a page source or the user adds one, so entity pages without a page download nothing new. Server rendering (for SEO and first paint) is a follow-up: the compiler is pure, so the server can compile and prefetch refs later.

**Scoped CSS.** `theme.css` has globals (`:root` variables, `*`, `html, body`, `img`, `a`, a Google Fonts import). Port as `page-kit.css`, imported only by the lazy kit chunk:
- Every selector prefixed with `.geo-page` (the RenderPage root); `:root` variables move onto `.geo-page`; `html, body` rules dropped; `*` becomes `.geo-page *`.
- The Google Fonts import is dropped; `--font` points at the app's font variable so pages look like Geo.
- The app's Tailwind 4 preflight sits in `@layer base`; the kit CSS is unlayered, so it wins inside `.geo-page` without `!important`. Kit class names keep the `g-` prefix, which no Tailwind utility uses.
- Light mode only in v1 (the app has no dark theme).
- Bands are full-bleed in the lab; inside the entity page they span the content column with rounded corners.

**Charts and graphs.** `registry.tsx` already `lazy()`-loads `Chart` (Recharts) and `Graph` (d3-force); kept as is, so Recharts loads only for pages with a chart.

**New dependencies** (web app): `@markdoc/markdoc`, `marked` (kit markdown; app's markdown-it could replace it later), `recharts`, `d3-force` (+ types), `zod` (already in the lockfile transitively, used by `runtime/schema.ts`). All are in lazy chunks; the entity page's initial bundle is unchanged. I'll report chunk sizes from `next build` at checkpoint 3.

## 3. Links

`core/utils/graph-link.ts` callers: `markdown-core.ts` (markdown-it link validation), `graph-link-extension.tsx` (TipTap paste/input rules), `editor.tsx` (click navigation via `resolveGraphLinkHref`). All expect an *entity* link: `GraphUrl.toEntityId('graph://space/ID')` returns `space/ID`, which fails `validateEntityId`, so they already reject the new forms. `data-selectors.ts` uses `GraphUrl` directly on its own inputs.

Plan:
- New `core/pages/graph-ref.ts`: `parseGraphRef(href)` returns `{ kind: 'entity' | 'space' | 'claim' | 'fact' | 'new', id, space?, property? }` for `graph://ID[?s=]`, `graph://space/ID`, `graph://claim/ID`, `graph://fact/E/P[?s=]`, `graph://new/slug`, plus the `geo:` aliases; and `toGraphHref`. IDs validated with `validateEntityId` / `validateSpaceId`.
- `parseGraphLinkHref` / `resolveGraphLinkHref` keep their exact contract (entity only, `null` otherwise). Existing tests stay; I add cases proving `graph://space/…`, `claim/…`, `fact/…`, `new/…` still return `null`, so text blocks are unchanged.
- The Markdoc `links.ts` uses `parseGraphRef` instead of its own `parseRef`.
- Kit links point at app routes (`NavUtils.toEntity(space, id)`, `NavUtils.toSpace(id)`) via Next `Link`, instead of geobrowser.io URLs. A claim opens its entity page; a fact opens the entity in its space.

## 4. Editing UX (minimum)

In `EditorFooter` (`partials/entity-page/entity-page-body.tsx`), a `PageSection` sits above `<Editor />`:
- Browse mode, page source present: the rendered page.
- Edit mode (`useUserIsEditing(spaceId)`), no page: a quiet "Add page" button. It writes a starter page (title, a links table with this entity, a `references` tag) and opens the editor.
- Edit mode, page present: two panes (stacked on narrow screens): left, a monospace `react-textarea-autosize` source editor; right, the live preview. Below the source, the validation list (errors red, warnings grey), each with its line number; clicking one moves the cursor to that line. "Remove page" deletes the value.
- Source edits write `storage.values.set` debounced (~400 ms), like text blocks write on editor update. Preview compiles from the in-memory source on each keystroke.

Not in v1: syntax highlighting, autocomplete for `@names`, entity search insert, block-level visual editing.

## 5. Validation

Runs in the browser:
- **Every keystroke (debounced ~150 ms), offline:** Markdoc parse, links table, alias resolution, tag and attribute names with "did you mean", `validateStatic` (schema, queries and values declared, literal-link-in-title check). No network.
- **Debounced ~1.5 s after typing stops, online (read-only Geo lookups):** `validateMarkdoc(source, { online: true })`: every linked id exists, fact property exists in its space, claim stance vs Supports/Opposes, same-name ambiguity, unlinked mentions, query fields, values. Each run gets an `AbortController`; a newer run cancels the older. Lookups go through the shared React Query cache, so re-validation mostly hits cache.
- Browse mode runs nothing extra: the renderer already shows a red fallback for a missing id.

## 6. Risks, left out, build plan

Risks:
- The lab client's GraphQL selections could drift from the app's API version; mitigated by using the same endpoint and running the eval pages online in tests that are skipped offline.
- The kit's CSS may still collide with app styles in corners (tables, headings). Checked with headless screenshots of all eight eval pages.
- Recharts 3 + React 19 in Next 16 Turbopack: untested in this app; lazy-loaded, behind an error boundary.
- Unlinked-mention checks send many search requests while typing; capped at 24 per run (as in the lab) and only after the 1.5 s pause.
- The local-only property id would be a real new property if published. Documented in `ids.ts`.

Left out deliberately: publishing, SSR, links as relations/backlinks, JSON input, agent CLI tools, page type and create flow, dark mode, side-panel rendering (route page only), a rich source editor.

Build plan (one commit each):
1. Dependencies; port `core/pages/geo` with the app transport + React Query cache; unit tests for row shaping with recorded responses.
2. `core/pages/graph-ref.ts` + tests; graph-link.ts no-regression tests.
3. Port `core/pages/runtime` and `core/pages/markdoc` (compile, links on graph-ref, validate); tests for compiler, link parsing, validator (offline), and the eight eval pages as fixtures compiling with 0 errors.
4. Port the kit + `RenderPage` into `partials/pages`, scoped `page-kit.css`, app links.
5. `ids.ts`, `PageSection` in the entity page (view, add, edit with preview and validation), properties sheet filter.
6. Typecheck, lint, tests; headless Playwright screenshots of a dev-only fixture route rendering the eval pages, signed out; bundle sizes; manual steps for Bryan.
