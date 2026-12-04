import yaml from 'js-yaml';

/** The front matter block: `---` lines around YAML at the very start of the source. */
const FRONT_MATTER = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

/** The front matter `title`, trimmed; null when there is none or the YAML does not parse. */
export function frontMatterTitle(source: string): string | null {
  const m = FRONT_MATTER.exec(source);
  if (!m) return null;
  try {
    const fm = yaml.load(m[1] ?? '', { schema: yaml.JSON_SCHEMA }) as { title?: unknown } | null;
    return typeof fm?.title === 'string' && fm.title.trim() ? fm.title.trim() : null;
  } catch {
    return null;
  }
}

/**
 * `source` with its front matter title set to `title`, adding front matter or a title line when
 * missing. Null when the title spans several lines (a block scalar), which this does not rewrite.
 */
export function withFrontMatterTitle(source: string, title: string): string | null {
  const line = `title: ${JSON.stringify(title)}`;
  const m = FRONT_MATTER.exec(source);
  if (!m) {
    if (/^---\s*$/m.test(source.split('\n', 1)[0])) return null;
    return `---\n${line}\n---\n\n${source}`;
  }
  const start = m[0].indexOf('\n') + 1;
  if (m[1] === undefined) return source.slice(0, start) + line + '\n' + source.slice(start);
  const lines = m[1].split(/\r?\n/);
  const i = lines.findIndex(l => /^title[ \t]*:/.test(l));
  if (i === -1) lines.unshift(line);
  else {
    const rest = lines[i].replace(/^title[ \t]*:[ \t]*/, '');
    if (/^[|>]/.test(rest) || rest === '' || /^[ \t]+\S/.test(lines[i + 1] ?? '')) return null;
    lines[i] = line;
  }
  return source.slice(0, start) + lines.join('\n') + source.slice(start + m[1].length);
}
