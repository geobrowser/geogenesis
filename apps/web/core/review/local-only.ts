import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { ID } from '~/core/id';
import type { Relation, Value } from '~/core/types';

/**
 * Local rows that review and publish must leave out. Feature modules register rules at startup
 * (`core/providers.tsx` imports them), so the rules hold before any feature code loads.
 */
export type LocalOnlyRule = {
  /** Entities typed with one of these (via a local `Types` relation): their rows and relations to them. */
  instancesOfTypes?: readonly string[];
  /** These entities' own rows and relations to them, e.g. ontology written locally until it is canonical. */
  entities?: readonly string[];
  /** Values of these properties, and relations of these types. */
  properties?: readonly string[];
};

/** A set of local-only rules and the filter that applies them. The app uses the one below. */
export function createLocalOnlyRules() {
  const instanceTypes = new Set<string>();
  const entities = new Set<string>();
  const properties = new Set<string>();

  function register(rule: LocalOnlyRule) {
    rule.instancesOfTypes?.forEach(id => instanceTypes.add(hex(id)));
    rule.entities?.forEach(id => entities.add(hex(id)));
    rule.properties?.forEach(id => properties.add(hex(id)));
  }

  /**
   * `values` and `relations` without the registered local-only rows. Instances are found from `Types`
   * relations in `context` (default `relations`), which must cover the whole store when the rows are a subset.
   */
  function filter<V extends Value, R extends Relation>(
    values: readonly V[],
    relations: readonly R[],
    context: readonly Relation[] = relations
  ): { values: V[]; relations: R[] } {
    if (instanceTypes.size === 0 && entities.size === 0 && properties.size === 0) {
      return { values: [...values], relations: [...relations] };
    }

    const blocked = new Set(entities);
    if (instanceTypes.size > 0) {
      for (const r of context) {
        // Instances of a local-only type are only ever typed by a local relation.
        if (!r.isLocal) continue;
        if (hex(r.type.id) === TYPES_HEX && instanceTypes.has(hex(r.toEntity.id))) blocked.add(hex(r.fromEntity.id));
      }
    }

    return {
      values: values.filter(v => !blocked.has(hex(v.entity.id)) && !properties.has(hex(v.property.id))),
      relations: relations.filter(
        r => !blocked.has(hex(r.fromEntity.id)) && !blocked.has(hex(r.toEntity.id)) && !properties.has(hex(r.type.id))
      ),
    };
  }

  return { register, filter };
}

const TYPES_HEX = ID.uuidToHex(SystemIds.TYPES_PROPERTY);

// Runs over every local change on each review recompute: store ids are already dashless lowercase,
// so only normalize the ones that are not.
const NEEDS_NORMALIZING = /[-A-F]/;
function hex(id: string): string {
  return NEEDS_NORMALIZING.test(id) ? ID.uuidToHex(id) : id;
}

const appRules = createLocalOnlyRules();
export const registerLocalOnly = appRules.register;
export const withoutLocalOnly = appRules.filter;
