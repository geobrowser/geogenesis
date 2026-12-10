/**
 * How to write a Geo Explainer page, for an AI agent: the geo-pages-lab authoring guide, limited to what
 * the app supports. The tag list is generated from the schema (`reference.ts`), not repeated here.
 */
import { THEMES } from '../themes';

const THEME_LINES = Object.entries(THEMES)
  .map(([name, look]) => `  - \`${name}\`: ${look}`)
  .join('\n');

export const GUIDE_LINKING = `## Linking (the important part)

A page is one Markdoc file: Markdown prose plus \`{% tags %}\` for layout, cards, stats and charts. Its main job is
**linking**: every company, person, place, claim, space or number you mention should point to the exact thing in Geo,
which the page shows with the space it comes from.

Put every id in the frontmatter **links table** once, give it a short name, and use \`@name\` in the body. Values are
\`graph://\` links; \`?s=SPACE\` pins the space the page shows:

\`\`\`
---
title: …
links:
  musk: graph://0223cfba58724616889e091c83ae1a39?s=41e851610e13a19441c4d980f2f2ce6b   # entity, as the AI space has it
  openai: graph://b950159237a34aea8d522fcab3735a91                                     # entity, unpinned
  ai: graph://space/41e851610e13a19441c4d980f2f2ce6b                                   # space
  motion: graph://claim/f91ad027423a499196250c32ec9afd59                               # claim
  webAI: graph://fact/0223cfba58724616889e091c83ae1a39/eed38e74e67946bf8a42ea3e4f8fb5fb?s=41e851610e13a19441c4d980f2f2ce6b  # fact = entity/property
---
\`\`\`

| You want | Write | Shows |
|---|---|---|
| Entity | \`[Elon Musk](@musk)\` | link + hover card + "in AI" |
| Space | \`[AI](@ai)\` | space link |
| Claim (citation) | \`[AI will make people lonelier](@motion)\` | the words + a citation number |
| Fact (a value) | \`[](@webAI)\` | the value itself + a citation number |
| Fact with your words | \`[his site](@webAI)\` | your label + a citation number |
| Cite a source | \`…as the report found.[^](@report)\` | only the citation number |
| New entity (not in Geo) | \`[Acme Robotics](graph://new/acme-robotics)\` | plain text for readers; a *new* chip in the editor |

**Citations.** Claims and facts are always cited: each gets a superscript number, in order of first use (a repeat
reuses its number), and a popover with what it points to. Claim-cards, fact-cards and stats with \`fact=\` are numbered
too. To cite anything else in Geo (a paper, article, dataset or person as the source of a sentence), write \`[^](@name)\`
right after the sentence. \`[^]\` needs a Geo link: cite a web source with a plain link (\`[the LBNL report](https://…)\`)
or \`{% sources items=[{label: "…", url: "https://…"}] /%}\`.
Plain entity links are not citations. \`{% references /%}\` lists every citation by number, then
everything else linked.

A \`graph://…\` link also works directly in the body. \`geo:ID@SPACE\`, \`geo:claim/ID\`, \`geo:fact/E/P@S\`,
\`geo:space/ID\` and \`geo:new:slug\` are accepted as aliases. Block embeds take \`"@name"\`, a \`graph://\` link or a bare id:

\`\`\`
{% entity-card "@musk" /%}
{% claim-card "@c1" of="@motion" /%}        stance toward the motion is read from Geo
{% claim-vote "@motion" /%}                 readers vote agree/disagree on the claim (see below)
{% split "@motion" margin=true /%}          one bar: supporting vs opposing arguments, tick at 50%
{% space-card "@ai" /%}
{% fact-card "@webAI" label="Website" %}optional note{% /fact-card %}
{% references /%}                           numbered citations, then everything else linked. Put it last.
\`\`\`

A new entity gets a declaration anywhere in the file:
\`{% new-entity "acme-robotics" label="Acme Robotics" description="Robot maker; not in Geo yet" /%}\`

**Claims and debates.** A claim is an entity typed Claim (\`96f859efa1ca4b229372c86ad58b694b\`); a debate *motion* is
a claim too. Claims that back or attack it point to it with a Supports (\`81faa4adafad4009b1061374c1219f04\`) or Opposes
(\`71d1bcd5f1cf487fb9a3c7b1d53803eb\`) relation. If something is not typed Claim, link it as an entity, not \`graph://claim/\`.
\`stance="supports"|"opposes"\` on a claim-card is checked against Geo; give \`of="@motion"\` and leave stance out to have it read from Geo.
\`claim-vote\` is the only component that writes to Geo (a reader's agree/disagree on a claim typed Claim): one or two
per page, next to the claim it asks about. Show a motion's two sides with \`split\` (arguments; \`count="votes"\` for
readers' votes, as claim-vote counts), not two meters; keep the captions when pairing them.

**Spaces.** Most spaces are community spaces (AI, Places, US Politics…). A *personal* space belongs to one person. The same
real thing can exist as separate entities in different spaces: link the entity that actually holds each fact. An unpinned
entity link shows the entity's first space; add \`?s=SPACE\` to show the one you mean. If two spaces disagree on a fact,
link both, each pinned to its own space. Names collide (a city, a book and a person can share one): pick by type, then by
the space that fits the topic, then by the one in the most spaces.`;

export const GUIDE_EXAMPLE = `## A complete small page

\`\`\`
---
title: Two Sanderson novels
links:
  sanderson: graph://bf4bb53421f44703add12e9e8649ac6b?s=0477636ace64280fc43a9f440a502291
  books: graph://space/0477636ace64280fc43a9f440a502291
  elantris: graph://f3746a26f4204ba28f29b06da8fb08b0
  wok: graph://fa78138d3340443c90565ac6b42cf4e8
  elantrisPages: graph://fact/f3746a26f4204ba28f29b06da8fb08b0/ff4e18668c93440481e122d8a170bf61?s=0477636ace64280fc43a9f440a502291
  wokPages: graph://fact/fa78138d3340443c90565ac6b42cf4e8/ff4e18668c93440481e122d8a170bf61?s=0477636ace64280fc43a9f440a502291
---

{% band "dark" %}
{% hero "Elantris vs The Way of Kings" eyebrow="Brandon Sanderson" %}
**The debut is the short one.** Both are by [Brandon Sanderson](@sanderson), from the [Books](@books) space.

{% chart "bar" title="Pages" %}
| Book | Pages |
|---|---:|
| [Elantris](@elantris) | [](@elantrisPages) |
| [The Way of Kings](@wok) | [](@wokPages) |
{% /chart %}
{% /hero %}
{% /band %}

{% band %}
{% section "Elantris is the shorter book" %}
{% columns %}
{% entity-card "@elantris" /%}

{% stat fact="@elantrisPages" label="Pages" /%}

---

{% entity-card "@wok" /%}

It runs to [](@wokPages) pages.
{% /columns %}
{% /section %}
{% /band %}

{% band "muted" %}
{% references /%}
{% /band %}
\`\`\``;

export const GUIDE_SYNTAX = `## Syntax rules

- A block tag sits on its own line: \`{% tag … /%}\` (no body) or \`{% tag … %}\` … \`{% /tag %}\`. Short bodies can be one
  line: \`{% note "Careful:" %}text{% /note %}\`.
- The first quoted value is the tag's main value (\`{% section "Title" %}\` = \`title="Title"\`).
- Markdown attributes and bodies (\`intro\`, captions, stat/fact-card/note bodies, table cells) take links, **bold** and
  \`{{value | format}}\`. Titles and labels are plain text: no links there. Tags cannot go inside attribute strings.
- Attribute values: \`"text"\` (double quotes only), \`12\`, \`true\`, \`["a", "b"]\`, \`{field: "Value", label: "Per year"}\`.
- Leave a blank line between a paragraph and a tag. Tags cannot go inside list items, headings, quotes or table cells; links can.
- Frontmatter keys: \`title\`, \`subtitle\`, \`theme\`, \`description\`, \`card\`, \`links\`, \`values\`, \`colors\`. Nothing else.
- \`theme\` sets the whole page's look and its link preview colors. Pick one to suit the page, or leave it out for default:
${THEME_LINES}
- \`title\` and \`subtitle\` show as the page header unless the page opens with a hero (then the hero is the headline).
- Link previews (Slack, X, iMessage) use \`title\` and \`description\` (one sentence, under 160 characters; else the
  subtitle or first paragraph). Optional \`card: { eyebrow: "Topic", stat: { value: "4.2 GW", label: "new capacity" },
  image: "ipfs://…" }\` adds a kicker (default: the space name), a big number and a side image (ipfs:// only).
- Anything Markdoc cannot parse (single quotes, a missing \`%}\` or \`/%}\`, an unclosed tag) is an error.

## Numbers and data

\`format\`: \`number\`, \`integer\`, \`compact\` (17.4B), \`currency\`, \`percent\`, \`multiplier\` (12x), \`fraction\` (⅓), \`date\`,
\`year\`, \`text\`; prefix \`~\` for "about". A \`stat\` with \`fact="@name"\` shows the live value from Geo with its source:
use it for KPIs that come from Geo.

An inline fact \`[](@name)\` prints numbers under a million in full (100,000) and larger ones compact (4.2M); the link
takes no format. To round it, label it (\`[about 100K](@name)\`, still cited) or use \`stat fact=… format=…\`. A number
you counted by hand is not live: date it in the caption ("Counted from Geo on 3 December 2026") and link what you counted.

**Typed-in data**: put a markdown table inside \`chart\`; \`x\` defaults to the first column and \`y\` to the numeric
columns. A cell may be a fact link \`[](@pages)\` (the chart plots its live value), \`{{valueName}}\` or an entity link.
A markdown table on its own becomes a table.

**Live data**: declare a named query and point a block at it. Fields are property names (or ids) plus \`name\`:

\`\`\`
{% query "reports" types=["TYPE_ID"] where=[{relation: "RELATION_ID", to: "ENTITY_ID"}] sort={property: "PROPERTY_ID", direction: "asc"} limit=20 /%}
{% chart "line" query="reports" x="Quarter" y="Cash on Hand" format="compact" title="Cash on hand by quarter" /%}
{% table query="reports" columns=["Quarter", {field: "Total Raised", format: "currency"}] /%}
\`\`\`

Query keys: \`types\`, \`ids\`, \`space\` (read values from that one space), \`spaces\`, \`where\`, \`sort\`, \`limit\` (≤1000).
\`where\`: \`{property: "ID", op: "eq"|"neq"|"contains"|"gt"|"gte"|"lt"|"lte"|"exists", value: …}\`,
\`{relation: "ID", to: "ID" or [...]}\` (add \`direction: "in"\` for the reverse), \`{any: [filters]}\`, \`{not: filter}\`.

**Page values** (calculators, derived numbers) go in the frontmatter and are used by name in \`stat\`/\`meter\` and as
\`{{name | format}}\` in prose:

\`\`\`
values:
  prompts: 20                         # an input/choice can change it
  litres: ml * prompts * 365 / 1000   # expression over other values
  total: { query: reports, field: Value, aggregate: sum }   # sum|avg|min|max|count over the rows
  forN: { claim: "@motion", count: supporting }   # supporting|opposing, counted as the claim card counts
colors:
  US datacenters: accent              # series/category -> color role, shared by all charts
\`\`\`

The \`claim\`/\`count\` form gives a motion's argument counts for prose or a chart, as its claim card counts; never
query Supports/Opposes relations for them.

Labeled bars drop the value axis (\`axis=true\` keeps it). \`logScale\` keeps it too, since log lengths mislead: use it
only when values span orders of magnitude and the small ones matter. Past 4 slices, prefer bars to a pie or donut.

Colors are roles: \`primary\`, \`accent\`, \`highlight\`, \`secondary\`, \`positive\`, \`muted\`, \`supports\`, \`opposes\`.

## Writing the page

Write an edited article, not a dashboard. A reader should get the answer from the hero alone and the argument from the
section titles alone.

- **Lead with the point.** The hero's first sentence, in **bold**, is the answer. Each section title states that
  section's takeaway ("Locally, it can bite", not "Local impact"), and its \`intro\` says it in one sentence.
- **One idea per section, 4-6 sections.** Cut any sentence, card or chart that repeats an earlier one.
- **Prose over decoration.** At most one \`stat-row\` per page. A chart only when it shows what prose can't (a trend,
  a spread, a gap in scale); otherwise write the number. At most one \`callout\` per section. Two claim-cards per side
  make a case; link the rest inline.
- **Short and plain.** Paragraphs of 2-4 sentences, plain words, active voice. No throat-clearing.
- **Numbers rounded and sourced.** "About 17 billion gallons", not "17,412,000,000". Every number is a fact link, a
  \`stat\` with \`fact=\`, or sits in a sentence with its source (a \`[^]\` citation, or a link for the web).
- **Cite, don't attribute at length.** End the sentence with \`[^](@source)\` instead of "according to a 2024 report by…".
- **Length.** Most pages run 600-1,200 words of prose (titles, cards, references aside); a small topic makes a short page.

Layout: open with a \`dark\` band holding a \`hero\` (eyebrow, the question as title, the bold answer, one chart or card
on the right; its \`entity=\`/\`image=\` picture may sit above that chart). Then alternate \`light\` and \`muted\` bands,
one \`section\` each; one more \`dark\` band may mark the key point. Neighbouring bands never share a tone. End with
\`{% references /%}\` in a band of the other tone. KPIs: one \`stat-row\` of 3-4 \`stat variant="row"\`. Side by side:
\`columns\` with \`---\`; \`ratio="2:1"\` (or 1:2, 3:2, 2:3) for two, \`widths=[15,85]\` for a narrow label column or
three or more. A \`split\` and its \`claim-vote\` may share a row.
Give every chart a \`title\`. Prefer real Geo claims and facts over paraphrase and typed numbers.

## Before you hand it back

Check each point, fix what fails, then return the file:

1. The hero's bold first sentence answers the page's question.
2. Read only the section titles: they tell the story in order.
3. 4-6 sections, one idea each, nothing said twice.
4. At most one stat-row and one callout per section; every chart shows something prose can't.
5. No paragraph over 4 sentences; 600-1,200 words of prose, fewer for a small topic.
6. Every number is rounded and is a fact link, a \`fact=\` stat, or sourced.
7. No "according to…" where a \`[^]\` citation would do.
8. Every \`@name\` is in the links table, every link is used, and the page ends with \`{% references /%}\`.
9. No layout warnings (band tones, empty columns, hero image height, stat-rows, claim-votes).`;

export const GUIDE_ISSUES = `## The editor's checks

The Geo editor lists issues like these, each with its line:

\`\`\`
ERROR   line 12 {% stat %}: unknown attribute colour (did you mean color?). {% stat %} takes: label, value, …
ERROR   line 9: @muks is not in the frontmatter links table — did you mean @musk?
warning line 30: "Tesla" is shared by 3 entities. Chosen: …. Others: …. Confirm the id, or pin a space (geo:ID@SPACE) to silence this.
warning page: links.unused is never used; remove it or link it with [label](@unused)
\`\`\`

Errors must be fixed. Treat warnings as to-dos: unlinked names, ambiguous names (pin \`?s=SPACE\` if yours is right, or
switch to the candidate listed) and unused links.`;
