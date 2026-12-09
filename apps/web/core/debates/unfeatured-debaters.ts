/**
 * Debaters whose debates Geo never picks to lead a surface (a claim page's lead debate), by the
 * product's standing call: Deeney and CptMoh are never featured, and the Geo team's own Yaniv Tal
 * and Preston Mantel are left off by default. Their debates still list everywhere a claim's debates
 * are listed; they are only never chosen as the one shown first.
 *
 * Matched on the debate's title, which geo-chat publishes as "<claim> | <name> vs. <name>" (older
 * debates: "<name> vs. <name> on <claim>", no bar), each name being the debater's display name at
 * publish time (sometimes with a "(handle)" or an "on <claim>" suffix). Lower-case, as compared.
 */
const UNFEATURED_DEBATER_NAMES: ReadonlySet<string> = new Set([
  'cptmoh',
  'deeney abdulmuiz anifowose',
  'yaniv tal',
  'preston mantel',
]);

/** The debater names in a debate title, normalized for comparison: no handle, no "on …" suffix. */
export function debaterNamesFromTitle(title: string): string[] {
  const separator = title.lastIndexOf(' | ');
  // The part after the last bar, else (older titles, or a bar inside an older title's claim) the
  // whole title. Only the first two parts are names: an older title's claim may hold a "vs." too.
  const pairs = separator === -1 ? [title] : [title.slice(separator + 3), title];
  for (const pair of pairs) {
    const parts = pair.split(/\s+vs\.?\s+/i);
    if (parts.length < 2) continue;
    return parts
      .slice(0, 2)
      .map(part =>
        part
          .replace(/\s+on\s+.*$/i, '')
          .replace(/\s*\([^)]*\)\s*$/, '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean);
  }
  return [];
}

/** Whether a debate (by its title) features someone Geo never leads with. */
export function featuresUnfeaturedDebater(title: string): boolean {
  return debaterNamesFromTitle(title).some(name => UNFEATURED_DEBATER_NAMES.has(name));
}
