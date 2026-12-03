import { type MdIssue as Issue, formatIssue } from '../markdoc/validate';

/** The editor's current issues as plain text, to paste back to the agent. */
export function issuesText(errors: Issue[], warnings: Issue[]): string {
  return [...errors.map(i => formatIssue('ERROR', i)), ...warnings.map(i => formatIssue('warning', i))].join('\n');
}
