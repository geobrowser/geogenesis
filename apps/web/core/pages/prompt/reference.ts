/** Tag reference for the authoring prompt, generated from the runtime schema so it cannot drift. */
import { z } from 'zod';

import { TAGS, allowedAttrs } from '../markdoc/compile';
import { components } from '../runtime/schema';

/** How each schema component that has no block tag is written, or null if Markdoc cannot produce it. */
export const NON_TAG_COMPONENTS: Record<string, string | null> = {
  Page: 'the whole file; frontmatter `title` and `subtitle`',
  Heading: '`## Heading` (markdown)',
  EntityLink: '`[label](@name)` with an entity link',
  SpaceLink: '`[label](@name)` with a space link',
  ClaimCite: '`[words](@name)` with a claim link',
  FactRef: '`[](@name)` with a fact link (empty label shows the value)',
  EntityChip: null,
};

const BODY: Record<string, string> = {
  children: 'tags and prose',
  text: 'prose',
  description: 'prose',
  label: 'label (markdown)',
  caption: 'caption (markdown)',
  lede: 'lede prose; tags inside stack on the right',
  data: 'a markdown table (the data), then prose',
  columns: 'columns split by a `---` line',
  none: 'none, close with `/%}`',
};

/** Prop a tag's body fills, so it is not listed again as an attribute. */
const BODY_PROP: Record<string, string> = {
  text: 'text',
  description: 'description',
  label: 'label',
  caption: 'caption',
  lede: 'lede',
  data: 'data',
};

function unwrap(s: z.ZodType): z.ZodType {
  let t = s;
  while (t instanceof z.ZodOptional) t = t.unwrap() as z.ZodType;
  return t;
}

function describe(name: string, s: z.ZodType | undefined): string {
  const t = s ? unwrap(s) : undefined;
  if (t instanceof z.ZodEnum) return `${name} (${(t.options as string[]).join('|')})`;
  if (t instanceof z.ZodBoolean) return `${name} (true|false)`;
  return name;
}

/** The first quoted value: the enum's options, or the prop it fills. */
function mainValue(name: string, s: z.ZodType | undefined): string {
  const t = s ? unwrap(s) : undefined;
  return t instanceof z.ZodEnum ? (t.options as string[]).join('|') : name;
}

/** One line per block tag: tag, main value, what it is, attributes, body. */
export function tagReference(): string {
  const rows = Object.entries(TAGS).map(([tag, def]) => {
    const spec = components[def.component];
    const shape = (spec.props as unknown as { shape: Record<string, z.ZodType> }).shape;
    const skip = new Set([def.primary, BODY_PROP[def.body]]);
    const attrs = allowedAttrs(tag)
      .filter(a => !skip.has(a))
      .map(a => describe(a, shape[a]));
    const main = def.primary ? ` "${mainValue(def.primary, shape[def.primary])}"` : '';
    const attrList = attrs.length ? ` Attributes: ${attrs.join(', ')}.` : '';
    return `- \`${tag}\`${main}: ${spec.doc}${attrList} Body: ${BODY[def.body]}.`;
  });
  const others = Object.entries(NON_TAG_COMPONENTS)
    .filter((e): e is [string, string] => e[1] != null)
    .map(([name, how]) => `- ${name}: ${how}`);
  return [...rows, '', 'Written without a tag:', ...others].join('\n');
}

/** Schema components the reference covers: every block tag's component plus the non-tag forms. */
export function referencedComponents(): Set<string> {
  return new Set([
    ...Object.values(TAGS).map(d => d.component),
    ...Object.entries(NON_TAG_COMPONENTS)
      .filter(([, how]) => how != null)
      .map(([name]) => name),
  ]);
}
