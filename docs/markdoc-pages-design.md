# Markdoc pages in apps/web: design (first real-app version)

Goal: create, edit and view an agent-style Markdoc page (GEO-3937 prototype) as a real Geo entity, locally. Nothing is published.

Revision 3 (2026-12-03): no-cost rule for pages that do not use Explainers (section 8). Explainer GraphQL documents generate into their own codegen output; editor CSS and creation code load lazily.

Revision 2 (2026-12-03): approved with changes. Bryan: pages are a dedicated entity type with a full-screen template, not an add-on to arbitrary entities. Codex architect review findings 2 to 6 applied (property creation, not publishable, flush on exit, storage notes + size limit, codegen documents through the app client, scoped CSS in a layer).

Lab sources ported: `geo-pages-lab/lab-base` (kit, runtime, geo client; newest, includes kit v3 + `Provenance plain`) and `geo-pages-lab/fmt-markdoc/src/markdoc` (compiler, links, validator).

## 1. Type, property and template

### Ontology (reserved ids, local only)

`core/pages/ontology.ts` holds two reserved constants. They are the ids these will have if they are ever published canonically; until then they exist only in the browser's local store.

| Id | Name | What |
|---|---|---|
| `EXPLAINER_TYPE_ID = 20f181d5ba6d4707b9161500370c8c7c` | **Explainer** | Entity type. An entity typed Explainer is a page. |
| `MARKDOC_SOURCE_PROPERTY_ID = c40c2920e7f2489e803c0852d17e0375` | **Markdoc source** | Text property on an Explainer: the page's Markdoc source. |

Name check: "Page" is taken by `SystemIds.PAGE_TYPE` (space tab pages) and by six graph entities named Page. "Article" is `TEMPLATE_ONTOLOGY.ARTICLE_TYPE_ID` in the Source template. "Report" names existing graph entities. No Geo entity is named "Explainer" (testnet search, 2026-12-03), and no template, `SystemIds` or `TEMPLATE_ONTOLOGY` entry uses it. "Explainer" also matches what the prototype pages are (the "Datacenters and Water" reference page).

Created locally the same way the app creates any property or type:
- The property: `storage.properties.create({ entityId: MARKDOC_SOURCE_PROPERTY_ID, spaceId, name: 'Markdoc source', dataType: 'TEXT' })` (Name, Data Type relation, `Types -> Property`, `store.setDataType`). Only if the store does not already have it in that space.
- The type: Name "Explainer", `Types -> Type` (`SystemIds.SCHEMA_TYPE`), and `Properties -> Markdoc source` so the type's schema lists it.
- `ensureExplainerOntology({ storage, spaceId })` does both, idempotently. It runs when an Explainer is created.

### Not publishable in v1

These ids must not reach a proposal until they are published canonically (otherwise several spaces could publish competing definitions of one global id).

`core/review` owns a small registry of local-only rules: `local-only-rules.ts` holds them (no imports, since every route loads it) and `local-only.ts`'s `withoutLocalOnly(values, relations, context)` applies them, loading only with review and publish. Review knows nothing about pages: `core/pages/local-only.ts` registers two separate rules, and `core/providers.tsx` imports it so they hold before any review or publish runs.

1. **Ontology not yet canonical** (`entities` + `properties`): the Explainer type and Markdoc source property entities' own rows (what `ensureExplainerOntology` writes into the user's space), relations to them, and every value of the source property.
2. **Page instances not publishable** (`instancesOfTypes`): every value and relation of an entity typed Explainer, and every relation pointing at one. Explainers are found from local `Types -> Explainer` relations in `context` (the whole store, deleted ones included); the type is unpublished, so every Explainer has that relation locally, and synced relations are skipped before any id work.

The filter is applied once, in `core/review/pending-changes.ts`, the one projection of pending local changes. Net changes (flow bar counts, review space list), the review panel's per-space rows (publish selection, discard) and `useLocalChanges` all read it. `usePublish` and `useBulkPublish` run the same filter on their input, so the empty check, the ops and `setAsPublished` cover one set. Filtering ops alone is not enough: `setAsPublished` would mark the Explainer rows published, and persistence deletes published rows.

**Path to publishing pages:** publish the type and property once, canonically; stop `ensureExplainerOntology` writing them into user spaces; then drop rule 2. Rule 1 then only matters for ontology rows already written locally, and can go once those are cleared. Instance detection would also need to accept synced `Types` relations by then (the `isLocal` shortcut assumes the type is unpublished), which stops mattering once rule 2 is gone.

### Template dispatch

`core/templates/registry.ts` gets an `explainer` template:
- `typeIds: [EXPLAINER_TYPE_ID]`, first in precedence (a product-owned record type that nothing else is co-typed with), not behind `entityTemplatesV2`, so `StableEntityTemplateId` includes it.
- A new definition field `fullPage: true` (unset for every other template): the template is the whole page in both modes. `customBrowseView` keeps returning `'generic'` in edit mode for the others and returns `'explainer'` in edit mode too, and the sticky header reads the same field through `resolveEntityTemplateFromTypes` and draws nothing.

No conflict with existing templates: claim, topic, person, and the v2 ones only match their own type ids; the server route (`page.tsx`) only branches on `person`, `topic`, debates, community calls, bounties and post-only entities, and an Explainer is none of those. Because the type is unpublished, the server never sees an Explainer (a locally created entity is not in the API); dispatch happens on the client in `EntityPageBody`, which reads types from the local store, as the other templates do.

`EntityPageBody` with `customView === 'explainer'` returns the explainer view and nothing else: no cover, heading, metadata header, tabs, block editor, properties sheet, backlinks or comments. The layout's `EntityStickyHeader` also draws nothing for an Explainer. The app's top navigation stays (it holds the edit toggle and the review/publish entry).
- **Browse mode**: only the rendered page, full width.
- **Edit mode**: full-screen split view: source editor (left), live preview (right), validation list under the source. Stacked on narrow screens.
- **Side panel**: the rendered page, read-only (no editor in the side panel in v1).

### Creating one locally

The navbar "Create" menu (`create-entity-dropdown.tsx`) gets **New explainer**, next to New entity / New property, behind a new local feature flag `explainerPages` (off by default, so nobody else sees it). It follows the New property pattern: navigate to a new entity id with `?edit=true&type=explainer`. `AutomaticModeToggle` handles `type=explainer`: `ensureExplainerOntology`, a `Types -> Explainer` relation, Name "Untitled explainer", and a starter source (frontmatter title, links table, a heading, `{% references /%}`). The page opens in edit mode as an Explainer.

## 2. Storage

The source is one Text value: entity × `MARKDOC_SOURCE_PROPERTY_ID` × space (value ids are keyed by entity, property and space, `core/id/create-id.ts`). So it is **one page per entity per space**; the explainer view reads the value in the route's space.
- The local store has no size guard; the editor enforces a **64 KB source limit** (lab pages are 8–20 KB): typing past it is refused with a message, and a longer pasted source is not saved.
- Proposal review diffs values word by word over the whole string (`core/utils/diff/diff.ts`), not line by line. Fine for review of local changes; needs a look (and SDK/publish size limits tested) before pages are publishable.
- Dedicated Page entities are already the model here. Independent versioning, ownership, multiple pages per entity and links-as-relations (backlinks) are later work.

## 3. Rendering

Folder layout (non-React logic in `core`, React in `partials`):

```
apps/web/core/pages/
  ontology.ts, local-only.ts, ensure-ontology.ts, starter.ts
  graph-ref.ts                graph:// parser for all link kinds (section 4)
  markdoc/                    compile.ts, links.ts, validate.ts, didyoumean.ts   (from fmt-markdoc)
  runtime/                    schema.ts, validate.ts, refs.ts, provenance.ts, stance.ts,
                              ambiguity.ts, textcheck.ts, expr.ts                 (from lab-base)
  geo/                        documents.tsx (codegen'd GraphQL documents), client.ts (row shaping,
                              lab API), fields.ts, ids.ts, types.ts, fixtures.ts
  fixtures/t1..t8.mdoc        eval-r2 Markdoc pages, used by tests and /dev/explainer/t1..t8
apps/web/partials/pages/
  kit/                        layout, text, links, cards, numbers, data, Chart, Graph, Markdown,
                              registry, context, ErrorBoundary, format + page-kit.css
  render-page.tsx             RenderPage (from runtime/RenderPage.tsx)
  explainer-view.tsx          the template: browse view, or edit split view
  source-editor.tsx           source textarea with flush handling, validation list
```

**Data access.** The lab queries are static selections with variable filters, so they become codegen documents (`graphql()` from `core/pages/geo/gql`, a second codegen output, so the app-wide `core/gql` documents map every route loads does not carry them) run through the app's `graphql()` client in `core/io/graphql-client.ts` (UUID normalization, deadlines, retry classification, request ids). The lab's row shaping (`toRow`, `runQuery`, `getClaim`, `getFact`, `searchEntities`) is kept on top of it.
- Cache: React Query (`queryClient.fetchQuery`, keys `['explainer', kind, ...args]`, a few minutes' staleTime), shared by renderer, hover cards and validator.
- Batching: page refs resolve in batches (one `entities(id in [...])` request per kind and chunk), not one request per link.
- Cancellation: the validator never passes its `AbortSignal` into shared queries. It checks the signal between steps and drops stale results, so cancelling a validation can never abort a query the renderer or a hover card is waiting on.

**Client vs server.** v1 renders on the client: the source is in the local store, the kit uses hooks, hover cards, sliders and lazy charts. `explainer-view.tsx` loads the kit with `next/dynamic`, so non-Explainer entity pages download nothing new. Server rendering is a follow-up (once Explainers can be published, the server can read them).

**Scoped CSS.** `theme.css` is ported as `page-kit.css`, imported only by the lazy kit chunk:
- All rules inside `@layer components`, every selector prefixed with `.geo-page` (the RenderPage root). This beats Tailwind's preflight (`@layer base`) and still lets Tailwind utilities override where the app needs to.
- `:root` variables move onto `.geo-page`; `html, body` rules dropped; `*` becomes `.geo-page *`; the Google Fonts import is dropped and `--font` uses the app's font.
- A unit test parses `page-kit.css` and fails on any selector not scoped under `.geo-page` (keyframes excepted).
- Light mode only in v1.

**Charts and graphs.** `registry.tsx` already `lazy()`-loads `Chart` (Recharts) and `Graph` (d3-force); kept.

**New dependencies** (web app): `@markdoc/markdoc`, `marked` (kit markdown), `recharts`, `d3-force` (+ types), `js-yaml` (frontmatter; replaces the lab's `Bun.YAML`), `zod` (`runtime/schema.ts`). All in lazy chunks (section 8).

## 4. Links

`core/utils/graph-link.ts` callers: `markdown-core.ts` (markdown-it link validation), `graph-link-extension.tsx` (TipTap paste/input rules), `editor.tsx` (click navigation via `resolveGraphLinkHref`). All expect an entity link, and `GraphUrl.toEntityId('graph://space/ID')` returns `space/ID`, which fails `validateEntityId`, so they already reject the new forms.

- New `core/pages/graph-ref.ts`: `parseGraphRef(href)` returns `{ kind: 'entity' | 'space' | 'claim' | 'fact' | 'new', id, space?, property? }` for `graph://ID[?s=]`, `graph://space/ID`, `graph://claim/ID`, `graph://fact/E/P[?s=]`, `graph://new/slug` and the `geo:` aliases, plus `toGraphHref`.
- `parseGraphLinkHref` / `resolveGraphLinkHref` keep their contract (entity only). New tests prove the new forms still return `null`, so text blocks are unchanged.
- The Markdoc `links.ts` uses `parseGraphRef`.
- Kit links point at app routes (`NavUtils.toEntity`, `NavUtils.toSpace`) instead of geobrowser.io URLs.

## 5. Editing

- Source editor: monospace `react-textarea-autosize`. The preview compiles from the in-memory source on every keystroke.
- Saving: the source is written to the store debounced (~400 ms), and **flushed synchronously** on blur, on leaving edit mode, on entity or space change, on unmount, and before Remove. Same reason TipTap persists on blur and edit→view (`partials/editor/editor.tsx`). A test types and then immediately toggles edit mode / unmounts, and checks the store has the last text.
- Validation list under the source: errors red, warnings grey, line numbers; clicking one moves the cursor to that line.
- Not in v1: syntax highlighting, `@name` autocomplete, entity search insert, visual editing.

## 6. Validation

- **Every keystroke (debounced ~150 ms), offline:** Markdoc parse, links table, alias resolution, tag and attribute names with "did you mean", `validateStatic`. No network.
- **Online (read-only Geo lookups), on blur of the source editor and on a "Check links" button**, not on every pause: ids exist, fact property in its space, claim stance, same-name ambiguity, unlinked mentions (capped as in the lab), query fields, values. A newer run supersedes an older one (see cancellation above).
- Browse mode runs nothing extra: the renderer shows a red fallback for a missing id.

## 7. Risks, left out, build plan

Risks:
- Codegen uses the v2 staging schema (`codegen.ts`) while the app reads `api-testnet`. `core/gql` stays byte-identical to master; the Explainer output in `core/pages/geo/gql` was generated against today's schema.
- Kit CSS vs app styles in corners (tables, headings): checked with headless screenshots of all eight eval pages.
- Recharts 3 + React 19 in Next 16 Turbopack: lazy, behind an error boundary.
- A reserved id published by accident would become a real ontology entry: blocked by the publish filter, with tests.

Left out: publishing, SSR, links as relations/backlinks, JSON input, agent tools, dark mode, editing in the side panel, a rich source editor.

Build plan (one commit each):
1. Dependencies; `core/pages/geo` (codegen documents, row shaping on the app client, React Query cache, batching); tests for row shaping.
2. `graph-ref.ts` + tests; graph-link no-regression tests.
3. `core/pages/runtime` and `core/pages/markdoc`; tests for compiler, links, validator (offline), eval pages compiling with 0 errors.
4. Kit + `RenderPage` in `partials/pages`, scoped `page-kit.css` + selector test, app links.
5. Ontology, `ensureExplainerOntology`, publish/review filter + tests.
6. Template: registry entry, `fullPage`, `EntityPageBody` branch, sticky header, explainer view (browse, edit split view, flush + test), New explainer action behind `explainerPages`.
7. Typecheck, lint, tests; headless signed-out screenshots via a dev-only fixture route; bundle sizes; manual steps for Bryan.

## 8. Cost to pages that do not use Explainers

Rule (Bryan): Explainer support adds no meaningful cost to pages that do not use it.

- **Lazy:** Markdoc, the kit, runtime, validator, Recharts, d3-force, zod, the Explainer GraphQL documents, `page-kit.css`, `explainer-view.css` and the creation code (`explainer-store.ts`, starter source). `explainer-template.tsx` is a `next/dynamic` stub; `AutomaticModeToggle` imports `explainer-store` on demand.
- **Always on:** the ontology constants, the registry entry, the local-only rules and `withoutLocalOnly` (publish and review), the flag definition, the Create menu item and the registry's `fullPage` read in the sticky header.
- **No global CSS:** the editor's layout lives in `explainer-view.css`, not in arbitrary Tailwind utilities, because Tailwind scans every source file into the global stylesheet.
- **Measured** (next build, master cc388a847 vs branch): +1.7 to 1.9 KB gz shared first-load JS per route, +0.4 KB gz route JS on the entity route, 0 bytes of global CSS, and no Explainer request on non-Explainer pages. An Explainer page loads about 356 KB gz on demand. Full numbers are in the checkpoint 3 report.

### Fixture data

The eval pages' `datacenters-water` dataset (`geo/fixtures.ts`) is simulated, so it never reaches a real page. Fixture queries and `fixture:` ids work only after `provideFixtureData()` (`geo/fixture-source.ts`), which tests and the dev route call; with none provided, the validator reports them as errors at their line and the client refuses them. No product module imports `fixtures.ts`.
