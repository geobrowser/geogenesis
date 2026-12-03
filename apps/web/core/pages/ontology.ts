/**
 * Explainer pages: reserved ontology ids. LOCAL ONLY.
 *
 * These are the ids the Explainer type and its Markdoc source property will have if they are ever
 * published canonically. Until then they exist only in a browser's local store: `ensureExplainerOntology`
 * writes them locally, and `withoutLocalOnlyPages` keeps them (and every Explainer) out of proposals.
 * Do not reuse these ids for anything else, and do not publish them from a space: they are global, so
 * a second definition would compete with the canonical one.
 *
 * Name check (2026-12-03): "Page" is SystemIds.PAGE_TYPE (space tab pages), "Article" is in the Source
 * template, "Report" names existing graph entities; nothing in Geo or the app is named "Explainer".
 */
export const EXPLAINER_TYPE_ID = '20f181d5ba6d4707b9161500370c8c7c';
export const EXPLAINER_TYPE_NAME = 'Explainer';

export const MARKDOC_SOURCE_PROPERTY_ID = 'c40c2920e7f2489e803c0852d17e0375';
export const MARKDOC_SOURCE_PROPERTY_NAME = 'Markdoc source';

/** Largest source the editor saves (UTF-8 bytes). The local store has no size guard of its own. */
export const MAX_MARKDOC_SOURCE_BYTES = 64 * 1024;

export function markdocSourceBytes(source: string): number {
  return new TextEncoder().encode(source).length;
}
