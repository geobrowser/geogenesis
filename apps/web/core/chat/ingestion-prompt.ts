/** The message that starts a chat-driven ingestion. */
export function ingestionPromptText(url: string): string {
  // Backtick-wrap the URL so markdown doesn't mangle special chars.
  return `Please ingest this URL into this space and stage the entities: \`${url}\``;
}
