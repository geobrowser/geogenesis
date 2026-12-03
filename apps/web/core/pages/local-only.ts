import { registerLocalOnly } from '~/core/review/local-only-rules';
import { readStoredFeatureFlag } from '~/core/state/feature-flags';

import {
  EXPLAINER_TYPE_ID,
  LEGACY_EXPLAINER_TYPE_ID,
  LEGACY_MARKDOC_SOURCE_PROPERTY_ID,
  MARKDOC_SOURCE_PROPERTY_ID,
} from './ontology';

/** v1 drafts on the old reserved ids: their type and property rows, instances and content. Never published. */
export const LEGACY_EXPLAINER_RULE = {
  entities: [LEGACY_EXPLAINER_TYPE_ID, LEGACY_MARKDOC_SOURCE_PROPERTY_ID],
  properties: [LEGACY_MARKDOC_SOURCE_PROPERTY_ID],
  instancesOfTypes: [LEGACY_EXPLAINER_TYPE_ID],
};

/** Explainers on the placeholder ontology publish only with the explainerPages flag on. */
export function explainerRule(flagOn: () => boolean) {
  return {
    instancesOfTypes: [EXPLAINER_TYPE_ID],
    properties: [MARKDOC_SOURCE_PROPERTY_ID],
    when: () => !flagOn(),
  };
}

registerLocalOnly(LEGACY_EXPLAINER_RULE);
registerLocalOnly(explainerRule(() => readStoredFeatureFlag('explainerPages')));
