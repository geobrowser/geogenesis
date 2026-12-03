/**
 * Reserved, local-only ids for the Explainer type and its Markdoc source property. Never publish or
 * reuse them: they are global, so another definition would compete with a canonical one.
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
