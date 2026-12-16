/** Line by line, trimmed: geo-chat's own check trims, and a graph read may change line endings. */
function normalizeSchedule(schedule: string) {
  return schedule
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n');
}

export function sameSchedule(a: string, b: string) {
  return normalizeSchedule(a) === normalizeSchedule(b);
}
