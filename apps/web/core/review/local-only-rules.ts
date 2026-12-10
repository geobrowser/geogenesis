/**
 * Local rows that review and publish leave out, registered at startup (`core/providers.tsx`).
 * No imports: every route loads this; the filter in `local-only.ts` loads only with review and publish.
 */
export type LocalOnlyRule = {
  /** Entities typed with one of these (via a local `Types` relation): their rows and relations to them. */
  instancesOfTypes?: readonly string[];
  /** These entities' own rows and relations to them, e.g. ontology written locally until it is canonical. */
  entities?: readonly string[];
  /** Values of these properties, and relations of these types. */
  properties?: readonly string[];
  /** Applies only while this returns true, checked on every filter run. Keep it cheap. */
  when?: () => boolean;
};

export const localOnlyRules: LocalOnlyRule[] = [];

export function registerLocalOnly(rule: LocalOnlyRule) {
  localOnlyRules.push(rule);
}
