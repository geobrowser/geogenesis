/** The "Copy prompt for your AI" text: task, page context, data access, the guide and the tag reference. */
import { compile } from '../markdoc/compile';
import { type MdIssue as Issue, formatIssue } from '../markdoc/validate';
import { starterMarkdocSource } from '../starter';
import { GEO_GRAPHQL_ENDPOINT, copyQueriesText } from './geo-queries';
import { GUIDE_EXAMPLE, GUIDE_ISSUES, GUIDE_LINKING, GUIDE_SYNTAX } from './guide';
import { tagReference } from './reference';

export type PromptContext = {
  spaceId: string;
  spaceName: string | null;
  entityId: string;
  source: string;
};

export const REQUEST_PLACEHOLDER = '[Write what the page should be about here]';

/** True when `source` is still the starter page (nothing written yet). */
export function isStarterSource(source: string, spaceId: string): boolean {
  if (!source.trim()) return true;
  const title = compile(source).doc.title ?? '';
  return source.trim() === starterMarkdocSource({ title, spaceId }).trim();
}

export function buildAuthoringPrompt(ctx: PromptContext): string {
  const space = ctx.spaceName ? `${ctx.spaceName} (\`${ctx.spaceId}\`)` : `\`${ctx.spaceId}\``;
  const revise = !isStarterSource(ctx.source, ctx.spaceId);
  const task = revise
    ? `Revise the page below. Keep what works, fix what does not, and return the whole revised file.\n\nCurrent page:\n\n\`\`\`markdoc\n${ctx.source.trim()}\n\`\`\``
    : 'Write a new page.';

  return `# Write a Geo Explainer page

You are writing a page for Geo (geobrowser.io), a public knowledge graph, as one Markdoc file. The user will paste your
output into the Geo editor, which checks it and lists errors and warnings with line numbers. When the user pastes those
back, fix them and return the whole corrected file again.

## The task

What the page should be about: ${REQUEST_PLACEHOLDER}

The page lives in the Geo space ${space}, on the entity \`${ctx.entityId}\`. Link that space where it fits.

${task}

Return only the complete Markdoc file, in one \`\`\`markdoc code block.

## Rules

- Never invent or guess an id. Copy every id from a Geo lookup.
- When nothing in Geo fits, use a new entity: \`[Name](graph://new/slug)\` plus a \`{% new-entity %}\` declaration.
- Read only. Never publish, create or edit anything in Geo.

## Finding things to link

If you can install skills, use the official Geo query skill:
\`npx skills add geobrowser/geo-skills --skill geo-query\` (it covers entity lookup, name search, types and spaces).

Either way, Geo's GraphQL API answers reads with no auth: POST \`{"query": …, "variables": …}\` to
\`${GEO_GRAPHQL_ENDPOINT}\`. The skill does not cover claims with their Supports/Opposes, or which spaces hold a
fact; use these queries for those (and for everything, if you cannot install skills):

${copyQueriesText()}

Ids are 32 lowercase hex characters, no dashes. A property id from \`valuesList\` plus its entity id make a fact link.

${GUIDE_LINKING}

${GUIDE_EXAMPLE}

${GUIDE_SYNTAX}

## Tags

${tagReference()}

${GUIDE_ISSUES}
`;
}

/** The editor's current issues as plain text, to paste back to the agent. */
export function issuesText(errors: Issue[], warnings: Issue[]): string {
  return [...errors.map(i => formatIssue('ERROR', i)), ...warnings.map(i => formatIssue('warning', i))].join('\n');
}
