/** The format-neutral page contract every authoring format parses into. No React imports. */
import { z } from 'zod';

import { THEME_NAMES, type ThemeName } from '../themes';

// ---------------------------------------------------------------------------
// Query (mirrors src/geo/types.ts)

const id = z.string().regex(/^([0-9a-fA-F-]{32,36}|fixture:[a-z0-9-]+)$/, 'must be a Geo id (32 hex chars)');
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()]);

export const FilterSchema: z.ZodType = z.lazy(() =>
  z.union([
    z
      .object({
        property: z.string(),
        op: z.enum(['eq', 'neq', 'contains', 'gt', 'gte', 'lt', 'lte', 'exists']).optional(),
        value: scalar.optional(),
      })
      .strict(),
    z
      .object({ relation: id, to: z.union([id, z.array(id)]).optional(), direction: z.enum(['out', 'in']).optional() })
      .strict(),
    z.object({ any: z.array(FilterSchema) }).strict(),
    z.object({ not: FilterSchema }).strict(),
  ])
);

export const QuerySchema = z
  .object({
    fixture: z.string().optional(),
    space: id.optional(),
    spaces: z.array(id).optional(),
    types: z.array(id).optional(),
    ids: z.array(id).max(1000).optional(),
    where: z.array(FilterSchema).optional(),
    sort: z
      .object({ property: z.string(), direction: z.enum(['asc', 'desc']).optional() })
      .strict()
      .optional(),
    limit: z.number().int().min(1).max(1000).optional(),
    offset: z.number().int().min(0).max(1000).optional(),
  })
  .strict()
  .refine(q => q.fixture || q.types?.length || q.ids?.length || q.space || q.spaces?.length || q.where?.length, {
    message: 'query needs at least one of: types, ids, space, where',
  });

// ---------------------------------------------------------------------------
// Tree

export type PageNode = {
  /** Component name from the kit, e.g. "Chart". */
  type: string;
  props?: Record<string, unknown>;
  children?: PageNode[];
  /** Name of a query in PageDoc.queries, or an inline Query. Gives the node `rows`. */
  query?: string | Record<string, unknown>;
};

export type NewEntity = {
  /** Local id, must start with "new:" e.g. "new:acme-robotics". Reference it anywhere an entity id is accepted. */
  id: string;
  name: string;
  description?: string;
  /** Existing type ids (or other new: ids). */
  types?: string[];
  /** Relations to existing entities, keyed by relation (property) id. */
  relations?: Record<string, string[]>;
};

export type QueryValueDef = {
  query: string;
  field: string;
  aggregate?: 'sum' | 'avg' | 'min' | 'max' | 'count' | 'median';
  row?: string;
};
/** A claim's supporting or opposing count, as its claim card shows it (runtime/stance.ts stanceCount). */
export type StanceValueDef = { claim: string; count: 'supporting' | 'opposing' };
export type ValueDef = QueryValueDef | StanceValueDef;

export const COLUMN_RATIOS = ['1:1', '2:1', '1:2', '3:2', '2:3'] as const;
export type ColumnRatio = (typeof COLUMN_RATIOS)[number];
/** Grid track weights for two columns, from a ratio like "2:1". */
export const ratioWidths = (r: ColumnRatio): number[] => r.split(':').map(Number);
export const isStanceValue = (v: ValueDef): v is StanceValueDef => 'claim' in v;

export type PageDoc = {
  title?: string;
  /** Page theme (core/pages/themes.ts); absent for the default look. */
  theme?: string;
  queries?: Record<string, Record<string, unknown>>;
  /** Named derived numbers: an expression string ("power / onsite"), {query, field, aggregate?, row?} or {claim, count: supporting|opposing}. Use in Stat/Meter value props and {{name | format}} in text. */
  values?: Record<string, string | number | ValueDef>;
  /** Page-level series/category -> color map, shared by all charts, meters and stats. */
  colors?: Record<string, string>;
  /** Entities that do not exist in Geo yet. Simulated locally; never published. */
  newEntities?: NewEntity[];
  tree: PageNode;
};

export const PageNodeSchema: z.ZodType<PageNode> = z.lazy(() =>
  z
    .object({
      type: z.string(),
      props: z.record(z.string(), z.unknown()).optional(),
      children: z.array(PageNodeSchema).optional(),
      query: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    })
    .strict()
);

export const NewEntitySchema = z
  .object({
    id: z.string().regex(/^new:[a-z0-9-]+$/, 'new entity ids look like "new:my-thing"'),
    name: z.string().min(1),
    description: z.string().optional(),
    types: z.array(z.string()).optional(),
    relations: z.record(z.string(), z.array(z.string())).optional(),
  })
  .strict();

export const PageDocSchema = z
  .object({
    title: z.string().optional(),
    theme: z.enum(THEME_NAMES as [ThemeName, ...ThemeName[]]).optional(),
    queries: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
    values: z
      .record(
        z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'value names are identifiers'),
        z.union([
          z.string(),
          z.number(),
          z
            .object({
              query: z.string(),
              field: z.string(),
              aggregate: z.enum(['sum', 'avg', 'min', 'max', 'count', 'median']).optional(),
              row: z.string().optional(),
            })
            .strict(),
          z.object({ claim: z.string(), count: z.enum(['supporting', 'opposing']) }).strict(),
        ])
      )
      .optional(),
    colors: z.record(z.string(), z.string()).optional(),
    newEntities: z.array(NewEntitySchema).optional(),
    tree: PageNodeSchema,
  })
  .strict();

// ---------------------------------------------------------------------------
// Component props

const GEO_ID = /^[0-9a-fA-F-]{32,36}$/;
const entityRef = z
  .string()
  .refine(s => /^(new|fixture):/.test(s) || GEO_ID.test(s), 'must be a Geo entity id (32 hex), new:… or fixture:… id');
const geoId = z.string().refine(s => GEO_ID.test(s), 'must be a Geo id (32 hex chars)');
const field = z.string().min(1);
const format = z
  .string()
  .regex(
    /^~?(number|compact|currency|percent|multiplier|fraction|date|year|text|integer)$/,
    'format: number|compact|currency|percent|multiplier|fraction|date|year|text|integer, optional ~ prefix'
  );
const agg = z.enum(['count', 'sum', 'avg', 'min', 'max', 'median', 'distinct']);
const markdown = z.string();
/** The schema object every markdown-rendered prop uses (textcheck finds markdown props by identity). */
export const markdownSchema = markdown;
const numOrExpr = z.union([z.number(), z.string()]);
/** A palette role: primary|accent|highlight|secondary|positive|muted|supports|opposes|neutral, or navy|teal|orange|cyan|green|slate. Other values snap to the nearest palette color (validate warns). */
const colorProp = z.string();
const focus = z
  .string()
  .regex(
    /^(top|face|center|middle|bottom|left|right|\d{1,3}% \d{1,3}%)$/,
    'focus: top|face|center|bottom|left|right or "x% y%"'
  );
const literalData = z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])));

export const ChartKinds = ['bar', 'line', 'area', 'scatter', 'pie', 'donut', 'bubbles'] as const;

type Spec = {
  props: z.ZodObject;
  container?: boolean;
  /** 'required': needs `query` or a literal `data` prop. 'optional': can use rows. */
  data?: 'required' | 'optional';
  /** Prop names that hold field names to check against query rows. */
  fieldProps?: string[];
  inline?: boolean;
  doc: string;
};

const LINK_DOC =
  'In any markdown text: [label](geo:ENTITY_ID) entity, [label](geo:ENTITY_ID@SPACE_ID) entity as seen in a space, [label](geo:space/SPACE_ID) space, [label](geo:claim/CLAIM_ID) claim citation, [label](geo:fact/ENTITY_ID/PROPERTY_ID) or …/PROPERTY_ID@SPACE_ID fact (empty label shows the value), [label](geo:new:slug) new entity.';

export const components: Record<string, Spec> = {
  // ---- layout
  Page: {
    container: true,
    doc: 'Root. Children are usually Bands (full-bleed) or blocks.',
    props: z.object({ title: z.string().optional(), subtitle: z.string().optional() }).strict(),
  },
  Band: {
    container: true,
    doc: 'Full-bleed horizontal band. tone: light (white) | muted (pale blue-grey) | dark (navy, text turns light).',
    props: z.object({ tone: z.enum(['light', 'muted', 'dark']).optional() }).strict(),
  },
  Section: {
    container: true,
    doc: 'Titled section. intro is markdown (kept to ~70ch). accent = color of a bar down the left (e.g. "orange" for a warning section). rule = 2px rule under the title.',
    props: z
      .object({
        title: z.string().optional(),
        intro: markdown.optional(),
        accent: colorProp.optional(),
        rule: z.boolean().optional(),
      })
      .strict(),
  },
  Columns: {
    container: true,
    doc: 'Side-by-side columns; children are Column. ratio for two columns: "1:1" (default), "2:1", "1:2", "3:2", "2:3"; widths for any count, relative, e.g. [45,55]. Stacks on phones.',
    props: z
      .object({
        ratio: z.enum(COLUMN_RATIOS).optional(),
        widths: z.array(z.number().positive()).optional(),
        gap: z.enum(['sm', 'md', 'lg']).optional(),
        align: z.enum(['start', 'center']).optional(),
      })
      .strict(),
  },
  Column: { container: true, doc: 'One column inside Columns.', props: z.object({}).strict() },
  Grid: {
    container: true,
    doc: 'Equal-width grid (2-4 columns typical).',
    props: z.object({ columns: z.number().int().min(1).max(6).optional() }).strict(),
  },
  Card: {
    container: true,
    doc: 'Card. variant: surface (pale, borderless; default) | outline | rule (no box, colored 2px rule on top). index adds "1." before the title.',
    props: z
      .object({
        title: z.string().optional(),
        index: z.union([z.string(), z.number()]).optional(),
        variant: z.enum(['surface', 'outline', 'rule']).optional(),
        color: colorProp.optional(),
      })
      .strict(),
  },
  Tabs: { container: true, doc: 'Tabbed panels; children are Tab.', props: z.object({}).strict() },
  Tab: { container: true, doc: 'One tab inside Tabs.', props: z.object({ label: z.string() }).strict() },
  Callout: {
    container: true,
    doc: 'Highlighted note box. text is markdown.',
    props: z
      .object({
        tone: z.enum(['info', 'note', 'success', 'warning', 'danger']).optional(),
        title: z.string().optional(),
        text: markdown.optional(),
      })
      .strict(),
  },
  Hero: {
    container: true,
    doc: 'Page opener: eyebrow pill, big title, lede (markdown; **bold** the verdict). Children go in a right-hand visual slot (chart, image, card). Put inside a dark Band for the gold-standard look. entity/image adds a picture (focus = crop point: top|face|center|bottom|"x% y%"); an image shows once per page, so a later card of the same entity drops its cover. Links in the title stay quiet (no underline).',
    props: z
      .object({
        eyebrow: z.string().optional(),
        title: z.string(),
        lede: markdown.optional(),
        image: z.string().optional(),
        entity: entityRef.optional(),
        focus: focus.optional(),
      })
      .strict(),
  },
  Divider: { doc: 'Horizontal rule.', props: z.object({}).strict() },

  // ---- text
  Heading: {
    doc: 'Heading.',
    props: z.object({ text: z.string(), level: z.number().int().min(1).max(4).optional() }).strict(),
  },
  Text: {
    doc: 'Markdown paragraph(s). ' + LINK_DOC + ' {{valueName | format}} inserts a page value.',
    props: z.object({ text: markdown, size: z.enum(['sm', 'md', 'lg']).optional() }).strict(),
  },
  Caption: { doc: 'Muted small caption, e.g. under a chart (markdown).', props: z.object({ text: markdown }).strict() },
  Note: {
    doc: 'Muted note with a bold run-in label: "**label** text".',
    props: z.object({ label: z.string().optional(), text: markdown }).strict(),
  },
  Image: {
    doc: 'Image from src url or an entity’s avatar/cover. focus = crop point (top|face|center|bottom|"x% y%"); fit contain shows the whole image. An image already shown earlier on the page is skipped.',
    props: z
      .object({
        src: z.string().optional(),
        entity: entityRef.optional(),
        alt: z.string().optional(),
        caption: markdown.optional(),
        height: z.number().optional(),
        focus: focus.optional(),
        fit: z.enum(['cover', 'contain']).optional(),
      })
      .strict(),
  },

  // ---- linking (inline: usable as nodes inside Text-like flows; in prose prefer markdown geo: links)
  EntityLink: {
    inline: true,
    doc: 'Inline entity mention with hover card. space = show/link the entity as seen in that space.',
    props: z.object({ entity: entityRef, space: geoId.optional(), label: z.string().optional() }).strict(),
  },
  EntityChip: {
    inline: true,
    doc: 'Pill-style entity mention (same as EntityLink, chip look).',
    props: z.object({ entity: entityRef, space: geoId.optional(), label: z.string().optional() }).strict(),
  },
  SpaceLink: {
    inline: true,
    doc: 'Inline space mention with hover card.',
    props: z.object({ space: geoId, label: z.string().optional() }).strict(),
  },
  ClaimCite: {
    inline: true,
    doc: 'Inline claim citation: label text + numbered marker linking to References; hover shows the claim.',
    props: z.object({ claim: geoId, label: z.string().optional() }).strict(),
  },
  FactRef: {
    inline: true,
    doc: 'Inline fact: shows the value of entity.property (from space if given) with quiet provenance on hover.',
    props: z
      .object({
        entity: geoId,
        property: geoId,
        space: geoId.optional(),
        format: format.optional(),
        label: z.string().optional(),
      })
      .strict(),
  },
  EntityCard: {
    data: 'optional',
    fieldProps: ['fields'],
    doc: 'Card for one entity (entity prop) or, with a query, a grid of cards (one per row). fields = extra properties to show. cover none = no picture; focus = crop point. The cover is dropped when the same picture is already on the page (e.g. in the Hero).',
    props: z
      .object({
        entity: entityRef.optional(),
        space: geoId.optional(),
        fields: z.array(field).optional(),
        columns: z.number().int().min(1).max(6).optional(),
        limit: z.number().int().positive().optional(),
        cover: z.enum(['auto', 'none']).optional(),
        focus: focus.optional(),
      })
      .strict(),
  },
  SpaceCard: { doc: 'Card for a space: image, name, description.', props: z.object({ space: geoId }).strict() },
  ClaimCard: {
    doc: "Claim block. Compact by default: statement, space, stance, evidence counts, with sources/supporting/opposing/topics behind a Details toggle (showEvidence true = shown open, false = none; max = items per list). stance (supports|opposes) is checked against Geo's Supports/Opposes relations toward `of` (a motion claim id) or, without `of`, toward the other claims on the page; with `of` and no stance, the stance is read from Geo.",
    props: z
      .object({
        claim: geoId,
        of: geoId.optional(),
        showEvidence: z.boolean().optional(),
        stance: z.enum(['supports', 'opposes', 'neutral']).optional(),
        max: z.number().int().min(1).max(20).optional(),
      })
      .strict(),
  },
  ClaimVote: {
    doc: "A claim with the app's agree/disagree vote controls: the page's only write component. Shows the statement, its space and its supporting/opposing argument counts; a reader's vote is the same vote as on the claim's page. At most one or two per page, next to the claim it asks about.",
    props: z.object({ claim: geoId }).strict(),
  },
  Split: {
    doc: 'One claim\'s supporting and opposing arguments as a single bar split at the supporting share, tick at 50%, counts at each end (the same counts as claim-card). margin adds a headline ("Supporting ahead by 4"); for/against rename the sides.',
    props: z
      .object({
        claim: geoId,
        title: z.string().optional(),
        for: z.string().optional(),
        against: z.string().optional(),
        margin: z.boolean().optional(),
      })
      .strict(),
  },
  FactCard: {
    doc: 'Big-number card for one fact (entity.property in a space) with label and provenance link.',
    props: z
      .object({
        entity: geoId,
        property: geoId,
        space: geoId.optional(),
        label: z.string().optional(),
        description: markdown.optional(),
        format: format.optional(),
        color: colorProp.optional(),
      })
      .strict(),
  },
  References: {
    doc: 'One quiet block at the end of the page: every Geo link (numbered in order of first use, so [n] citations land here) and any Sources, grouped by the space they come from. Shown expanded and compact by default (open: false collapses it to one summary line). A page shows only one such block: References and Sources merge.',
    props: z
      .object({
        title: z.string().optional(),
        include: z.array(z.enum(['claims', 'facts', 'entities', 'spaces', 'sources'])).optional(),
        open: z.boolean().optional(),
      })
      .strict(),
  },
  Sources: {
    data: 'optional',
    doc: "Publication sources, shown inside the page's single references block (merged with References, grouped by space, expanded by default). With a query: the rows are the sources (name + Web URL + Publisher). Without: sources of every claim on the page and Sources relations of every queried row (from: all|claims|rows). items = hardcoded {label,url}; with items and no from, only the items are listed.",
    props: z
      .object({
        title: z.string().optional(),
        relation: z.string().optional(),
        from: z.enum(['all', 'claims', 'rows']).optional(),
        items: z.array(z.object({ label: z.string(), url: z.string().optional() }).strict()).optional(),
        open: z.boolean().optional(),
      })
      .strict(),
  },

  // ---- numbers
  Stat: {
    data: 'optional',
    fieldProps: ['field'],
    doc:
      'KPI. Value from: value (number or expression over page values), low+high (range), fact {entity,property,space}, or field+aggregate over query rows. ' +
      'format compact→17.4B, multiplier→12x, fraction→⅓, percent, currency; "~" prefix = approximate. variant: plain | row (inside StatRow) | card. description is markdown.',
    props: z
      .object({
        label: z.string().optional(),
        value: numOrExpr.optional(),
        low: numOrExpr.optional(),
        high: numOrExpr.optional(),
        fact: z.object({ entity: geoId, property: geoId, space: geoId.optional() }).strict().optional(),
        field: field.optional(),
        aggregate: agg.optional(),
        format: format.optional(),
        unit: z.string().optional(),
        prefix: z.string().optional(),
        description: markdown.optional(),
        source: markdown.optional(),
        color: colorProp.optional(),
        variant: z.enum(['plain', 'row', 'card']).optional(),
      })
      .strict(),
  },
  StatRow: {
    container: true,
    doc: 'Row of Stats with thin dividers and a dark rule on top (gold-standard KPI row).',
    props: z.object({ rule: z.boolean().optional() }).strict(),
  },
  Meter: {
    doc: 'Proportion bar. value/max are numbers or expressions. Meters with the same scale name share one total (sum of their values) unless max is given.',
    props: z
      .object({
        value: numOrExpr,
        max: numOrExpr.optional(),
        scale: z.string().optional(),
        color: colorProp.optional(),
        label: markdown.optional(),
        format: format.optional(),
      })
      .strict(),
  },

  Input: {
    doc: 'Slider bound to a page value (name must be in values; its value is the default). Stats/Text/Meters using it recompute live.',
    props: z
      .object({
        name: z.string(),
        label: z.string().optional(),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().optional(),
        format: format.optional(),
      })
      .strict(),
  },
  Choice: {
    doc: 'Segmented toggle buttons that set a page value (name must be in values).',
    props: z
      .object({
        name: z.string(),
        label: z.string().optional(),
        options: z.array(z.object({ label: z.string(), value: z.number() }).strict()).min(2),
      })
      .strict(),
  },

  // ---- data
  Table: {
    data: 'required',
    fieldProps: ['columns'],
    doc: 'Table of query rows or literal data. columns: field names or {field|expr, label, format, align}. expr computes per row: "[Per prompt] * 20 * 365". variant compact = borderless (gold standard). sort = "Field" | "-Field" | "none"; by default a date/quarter/year column sorts the rows oldest first.',
    props: z
      .object({
        columns: z
          .array(
            z.union([
              field,
              z
                .object({
                  field: field.optional(),
                  expr: z.string().optional(),
                  label: z.string().optional(),
                  format: format.optional(),
                  align: z.enum(['left', 'right']).optional(),
                })
                .strict(),
            ])
          )
          .optional(),
        data: literalData.optional(),
        variant: z.enum(['default', 'compact']).optional(),
        sort: z.string().optional(),
        limit: z.number().int().positive().optional(),
        title: z.string().optional(),
      })
      .strict(),
  },
  Chart: {
    data: 'required',
    fieldProps: ['x', 'y', 'series'],
    doc:
      'Chart of query rows or literal data. kind: bar|line|area|scatter|pie|donut|bubbles (circle area = value, labels beside). x = category/date field; y = numeric field(s). ' +
      'aggregate groups rows by x (relations explode; bucket year|month for dates). series splits into colored/stacked series. ' +
      'Bars show value labels (labels: false to hide) and drop the value axis and gridlines when every label fits (axis: true or logScale keeps it). Pie/donut legends show each value. Time-like x (Q3 2024, 2025, ISO dates) sorts by real date; line/area space points by real time. ' +
      'Colors come from the locked palette: color is a role (primary|accent|highlight|secondary|positive|muted). Categories or series named For/Against, Supporting/Opposing get the stance colors.',
    props: z
      .object({
        kind: z.enum(ChartKinds),
        x: field,
        y: z.union([field, z.array(field)]).optional(),
        data: literalData.optional(),
        aggregate: agg.optional(),
        bucket: z.enum(['year', 'month', 'day']).optional(),
        series: field.optional(),
        stacked: z.boolean().optional(),
        horizontal: z.boolean().optional(),
        sort: z.enum(['x', 'y', '-y', 'none']).optional(),
        limit: z.number().int().positive().optional(),
        title: z.string().optional(),
        caption: markdown.optional(),
        height: z.number().int().min(120).max(900).optional(),
        format: format.optional(),
        logScale: z.boolean().optional(),
        color: colorProp.optional(),
        labels: z.boolean().optional(),
        axis: z.boolean().optional(),
      })
      .strict(),
  },
  Graph: {
    data: 'required',
    fieldProps: ['relations'],
    doc: 'Node-link graph: query rows are nodes, plus entities they link to via the listed relations (default all except Types/Avatar/Cover). Only the best-connected hubs get labels (labels = how many, default 8), placed so they never overlap; hover any node for its name.',
    props: z
      .object({
        relations: z.array(field).optional(),
        height: z.number().int().min(200).max(1200).optional(),
        title: z.string().optional(),
        maxNodes: z.number().int().positive().optional(),
        labels: z.number().int().min(0).max(60).optional(),
      })
      .strict(),
  },
  List: {
    data: 'required',
    fieldProps: ['secondary'],
    doc: 'List of rows as entity links, with optional secondary field.',
    props: z
      .object({
        secondary: field.optional(),
        format: format.optional(),
        limit: z.number().int().positive().optional(),
        ordered: z.boolean().optional(),
      })
      .strict(),
  },
};

export type ComponentName = keyof typeof components;
export const componentNames = Object.keys(components);
export const LINK_SYNTAX = LINK_DOC;
