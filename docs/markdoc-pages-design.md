# Markdoc pages in apps/web: design (first real-app version)

Goal: create, edit, view and publish an agent-style Markdoc page (GEO-3937 prototype) as a real Geo entity.

Revision 7 (2026-12-03): the guide asks for shorter, edited pages (4-6 sections, 600-1,200 words, a checklist before hand-back); kit spacing and type refined.

Revision 6 (2026-12-03): numbered citations with popovers (section 3, Citations).

Revision 5 (2026-12-03): page themes (section 3, Themes).

Revision 4 (2026-12-03): short-term, pages publish with placeholder ontology that Bryan published in the Brooklyn test space. Canonical naming and ontology are in the spec on GEO-3937 (Article reuse proposal). Old reserved-id drafts stay local. Viewing needs no flag; the editor and publishing Explainer changes need `explainerPages`.

Revision 3 (2026-12-03): no-cost rule for pages that do not use Explainers (section 8). Explainer GraphQL documents generate into their own codegen output; editor CSS and creation code load lazily.

Revision 2 (2026-12-03): approved with changes. Bryan: pages are a dedicated entity type with a full-screen template, not an add-on to arbitrary entities. Codex architect review findings 2 to 6 applied (property creation, not publishable, flush on exit, storage notes + size limit, codegen documents through the app client, scoped CSS in a layer).

Lab sources ported: `geo-pages-lab/lab-base` (kit, runtime, geo client; newest, includes kit v3 + `Provenance plain`) and `geo-pages-lab/fmt-markdoc/src/markdoc` (compiler, links, validator).

## 1. Type, property and template

### Ontology (placeholder, published in Brooklyn)

`core/pages/ontology.ts` holds the ids. Short-term they point at placeholders Bryan published by hand in the Brooklyn test space (`b33584b4cf35f2e2a29d99f57cb4b526`). Canonical naming and ontology are in the spec on GEO-3937 (Article reuse proposal).

| Id                                                              | Name                                    | What                                                                            |
| --------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------- |
| `EXPLAINER_TYPE_ID = 5487cef970c54eb5b3d1c9385bf760b7`          | **Explainer (TBD Placeholder)**         | Entity type (`Types -> Type`). An entity typed with it is a page.               |
| `MARKDOC_SOURCE_PROPERTY_ID = 410e110c325a41398c549870df6bc81a` | **Explainer content (TBD Placeholder)** | Text property (`Types -> Property`, Data type Text): the page's Markdoc source. |

The app writes no ontology rows. Type relations and values reference global ids, so an Explainer works in any space, including spaces that do not hold the type. Creating one is ordinary local edits: a new entity, `Types -> Explainer (TBD Placeholder)`, Name, and the content value.

v1 used reserved ids (`LEGACY_EXPLAINER_TYPE_ID = 20f181d5…`, `LEGACY_MARKDOC_SOURCE_PROPERTY_ID = c40c2920…`) and wrote the type and property into the user's space locally. Drafts on those ids are not migrated: they stay local (below) and no longer render as Explainers.

### Review and publishing

Explainer changes publish through the normal proposal flow, in any space the user can edit (no allow-list).

`core/review` owns a small registry of local-only rules: `local-only-rules.ts` holds them (no imports, since every route loads it) and `local-only.ts`'s `withoutLocalOnly(values, relations, context)` applies them, loading only with review and publish. A rule can carry `when()`, checked on every filter run, so it applies only while that holds. Review knows nothing about pages: `core/pages/local-only.ts` registers two rules, and `core/providers.tsx` imports it so they hold before any review or publish runs.

1. **Old reserved ids** (always): the v1 type and property entities' own rows, relations to them, every value of the v1 property, and every row of an entity typed with the v1 type. Zero-migration safety for drafts written before the placeholders.
2. **Explainers without the flag** (`when` the `explainerPages` flag is off, read with `readStoredFeatureFlag`): every row of an entity locally typed with the placeholder type, relations pointing at one, and every value of the content property. Users without the flag cannot publish a half-made Explainer; with the flag on, Explainers publish like any entity.

Without the flag the placeholder type is also not offered: `searchRows` in `core/hooks/use-search.ts` (every entity picker and search box) drops it, and `?type=explainer` creates nothing. An entity typed Explainer only by an unpublished local `Types` relation shows a **Remove Explainer type** action in edit mode, which clears that row (not deletes it: a deleted row still marks the entity) so its pending edits return to review. Deleting a published Explainer deletes its `Types` relation locally too, so the whole delete stays local without the flag and publishes whole with it.

Explainers are found from local `Types` relations in `context` (the whole store, deleted ones included); synced relations are skipped, so a name edit on an already-published Explainer is not caught by rule 2 (its content edits still are, by property).

The filter is applied once, in `core/review/pending-changes.ts`, the one projection of pending local changes. Net changes (flow bar counts, review space list), the review panel's per-space rows (publish selection, discard) and `useLocalChanges` all read it. `usePublish` and `useBulkPublish` run the same filter on their input, so the empty check, the ops and `setAsPublished` cover one set. Filtering ops alone is not enough: `setAsPublished` would mark excluded rows published, and persistence deletes published rows. A flag toggle takes effect on the next recompute of pending changes (the next store change).

`graph://new` links are not created on publish: they render as "new" chips, and the editor warns once per page. Publishing is not blocked.

### Template dispatch

`core/templates/registry.ts` gets an `explainer` template:

- `typeIds: [EXPLAINER_TYPE_ID]`, first in precedence (a product-owned record type that nothing else is co-typed with), not behind `entityTemplatesV2`, so `StableEntityTemplateId` includes it.
- A new definition field `fullPage: true` (unset for every other template): the template is the whole page in both modes. `customBrowseView` keeps returning `'generic'` in edit mode for the others and returns `'explainer'` in edit mode too, and the sticky header reads the same field through `resolveEntityTemplateFromTypes` and draws nothing.

No conflict with existing templates: claim, topic, person, and the v2 ones only match their own type ids; the server route (`page.tsx`) only branches on `person`, `topic`, debates, community calls, bounties and post-only entities, and an Explainer is none of those, so it falls through to the default page. Dispatch happens on the client in `EntityPageBody`, which reads types from the store (published and local), as the other templates do. The template is not flag-gated: every viewer, signed out included, gets the full-screen page.

`EntityPageBody` with `customView === 'explainer'` returns the explainer view and nothing else: no cover, heading, metadata header, tabs, block editor, properties sheet, backlinks or comments. The layout's `EntityStickyHeader` also draws nothing for an Explainer. The app's top navigation stays (it holds the edit toggle and the review/publish entry).

- **Browse mode**: only the rendered page, full width.
- **Edit mode**: with `explainerPages` on, a full-screen split view: source editor (left), live preview (right), validation list under the source; stacked on narrow screens. Without the flag, the rendered page (editing is not offered, and never the generic property sheet).
- **Side panel**: the rendered page, read-only (no editor in the side panel in v1).

### Creating one locally

The navbar "Create" menu (`create-entity-dropdown.tsx`) gets **New explainer**, next to New entity / New property, behind a new local feature flag `explainerPages` (off by default, so nobody else sees it). It follows the New property pattern: navigate to a new entity id with `?edit=true&type=explainer`. `AutomaticModeToggle` handles `type=explainer`: a `Types -> Explainer (TBD Placeholder)` relation, Name "Untitled explainer", and a starter source (frontmatter title, links table, a heading, `{% references /%}`). The page opens in edit mode as an Explainer.

## 2. Storage

The source is one Text value: entity × `MARKDOC_SOURCE_PROPERTY_ID` × space (value ids are keyed by entity, property and space, `core/id/create-id.ts`). So it is **one page per entity per space**; the explainer view reads the value in the route's space.

- The local store has no size guard; the editor enforces a **64 KB source limit** (lab pages are 8–20 KB): typing past it is refused with a message, and a longer pasted source is not saved.
- Proposal review diffs values word by word over the whole string (`core/utils/diff/diff.ts`), not line by line. Readable for short pages; a long page's review diff is noisy. The 64 KB cap bounds what a proposal carries.
- Dedicated Page entities are already the model here. Independent versioning, ownership, multiple pages per entity and links-as-relations (backlinks) are later work.

## 3. Rendering

Folder layout (non-React logic in `core`, React in `partials`):

```
apps/web/core/pages/
  ontology.ts, local-only.ts, starter.ts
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

**Client vs server.** v1 renders on the client: the source is in the local store, the kit uses hooks, hover cards, sliders and lazy charts. `explainer-view.tsx` loads the kit with `next/dynamic`, so non-Explainer entity pages download nothing new. Server rendering is a follow-up (published Explainers are in the API, so the server can read them).

**Scoped CSS.** `theme.css` is ported as `page-kit.css`, imported only by the lazy kit chunk:

- All rules inside `@layer components`, every selector prefixed with `.geo-page` (the RenderPage root). This beats Tailwind's preflight (`@layer base`) and still lets Tailwind utilities override where the app needs to.
- `:root` variables move onto `.geo-page`; `html, body` rules dropped; `*` becomes `.geo-page *`; the Google Fonts import is dropped and `--font` uses the app's font.
- A unit test parses `page-kit.css` and fails on any selector not scoped under `.geo-page` (keyframes excepted).
- Light mode only in v1 (the app has no dark mode). The build compiles `light-dark()` into `--lightningcss-light/dark` variables set where `color-scheme` is declared, so a future dark mode must declare `color-scheme` in a kit rule; an inline style or an ancestor's `color-scheme` alone does not flip the values.

**Themes.** Front matter `theme:` picks `default`, `editorial`, `newsroom`, `mono` or `vivid` (`core/pages/themes.ts`, ported from the lab's examples branch). An unknown name is a compile error with a suggestion.

- A theme is only a set of CSS variables on `.geo-page[data-page-theme=NAME]`, at the end of `page-kit.css`; `RenderPage` sets the attribute. No component checks the theme: charts, graph nodes, meters, callout tones, stance colors, the dark band, the hero pill and popovers all read variables.
- Fonts are the app's (Calibre) or system stacks (serif, monospace, rounded, condensed); no theme downloads a font. Newsroom is dark in both schemes.
- `themes-contrast.test.ts` resolves every theme in light and dark from the CSS and requires 4.5:1 for body, muted, faint, link, pill, popover and button text on each surface they sit on, including cards on dark bands. Open item: the default theme's teal, orange and green big numbers on pale cards are below 3:1 (the gold-standard colors); the test pins them as the only exceptions.
- The share card takes the theme's dark band, eyebrow, rule and stat colors (`THEME_CARDS`); its text stays in Calibre.

**Citations.** Claims and facts are always numbered citations (inline links, claim-cards, fact-cards, stats with `fact=`); any other link becomes one with the label `^` (`[^](@source)`), which shows only the number. Plain entity links stay links with hover cards. Numbers follow first use in the page tree and a repeat keeps its number (`runtime/citations.ts`, computed from the doc, so they are stable across renders). The number opens a popover built like the relation chip popover (Radix, above the anchor, hover, focus or tap), portaled into the page root so kit styles and the page theme apply. The references block lists every citation once in a numbered list with its space and a link back to its first use, then publication sources from `{% sources %}`, then everything else linked, grouped by space.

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
- A v1 reserved id published by accident would become a real ontology entry: blocked by the publish filter (rule 1), with tests.

Left out: canonical ontology (GEO-3937 spec), creating `graph://new` entities on publish, SSR, links as relations/backlinks, JSON input, agent tools, dark mode, editing in the side panel, a rich source editor.

Build plan (one commit each):

1. Dependencies; `core/pages/geo` (codegen documents, row shaping on the app client, React Query cache, batching); tests for row shaping.
2. `graph-ref.ts` + tests; graph-link no-regression tests.
3. `core/pages/runtime` and `core/pages/markdoc`; tests for compiler, links, validator (offline), eval pages compiling with 0 errors.
4. Kit + `RenderPage` in `partials/pages`, scoped `page-kit.css` + selector test, app links.
5. Ontology, publish/review filter + tests.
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
