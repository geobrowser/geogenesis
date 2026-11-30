/**
 * The message that starts a chat-driven ingestion. `personalSpace` is a non-member's import, which goes
 * into their own space (GEO-3819); the route names that space to the agent in the Current context.
 */
export function ingestionPromptText(url: string, { personalSpace = false }: { personalSpace?: boolean } = {}): string {
  const where = personalSpace ? 'my personal space' : 'this space';
  // Backtick-wrap the URL so markdown doesn't mangle special chars.
  return `Please ingest this URL into ${where} and stage the entities: \`${url}\``;
}
