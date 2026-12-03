import { registerLocalOnly } from '~/core/review/local-only-rules';

import { EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID } from './ontology';

// Ontology not yet canonical: `ensureExplainerOntology` writes the type and property into the user's
// space. Retire this rule once both are published canonically and those writes stop.
registerLocalOnly({
  entities: [EXPLAINER_TYPE_ID, MARKDOC_SOURCE_PROPERTY_ID],
  properties: [MARKDOC_SOURCE_PROPERTY_ID],
});

// Explainer pages are not publishable in v1. Dropping this rule is what lets pages publish.
registerLocalOnly({ instancesOfTypes: [EXPLAINER_TYPE_ID] });
