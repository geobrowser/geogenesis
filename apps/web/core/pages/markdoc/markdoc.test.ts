import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FIXTURES_UNAVAILABLE, provideFixtureData } from '../geo/fixture-source';
import { FIXTURES as FIXTURE_DATA } from '../geo/fixtures';
import { collectRefs } from '../runtime/refs';
import { validateStatic } from '../runtime/validate';
import { compile } from './compile';
import { candidates, formatIssue, validateMarkdoc } from './validate';

const FIXTURES = path.resolve(__dirname, '../fixtures');
const E = '0223cfba58724616889e091c83ae1a39';
const S = '41e851610e13a19441c4d980f2f2ce6b';
const P = 'eed38e74e67946bf8a42ea3e4f8fb5fb';

const page = (body: string, links = '') => `---\ntitle: Test\n${links ? `links:\n${links}\n` : ''}---\n\n${body}\n`;

describe('compile', () => {
  it('compiles bands, sections and prose into the kit tree with source lines', () => {
    const c = compile(page('{% band "dark" %}\n{% section "Intro" %}\nHello **world**.\n{% /section %}\n{% /band %}'));
    expect(c.errors).toEqual([]);
    expect(c.doc.title).toBe('Test');
    const band = c.doc.tree.children?.[0];
    expect(band?.type).toBe('Band');
    expect(band?.props).toMatchObject({ tone: 'dark' });
    expect(band?.children?.[0]?.type).toBe('Section');
    expect(c.where.get('tree.children[0]')?.line).toBe(5);
  });

  it('resolves @aliases from the links table to internal geo: hrefs', () => {
    const c = compile(
      page(
        '[Elon Musk](@musk) is in [AI](@ai). Site: [](@site). [Acme](graph://new/acme)\n\n{% claim-card "@motion" /%}',
        `  musk: graph://${E}?s=${S}\n  ai: graph://space/${S}\n  site: graph://fact/${E}/${P}?s=${S}\n  motion: graph://claim/${E}`
      )
    );
    expect(c.errors).toEqual([]);
    const kinds = collectRefs(c.doc).map(r => r.kind);
    expect(kinds).toEqual(expect.arrayContaining(['entity', 'space', 'fact', 'claim', 'new']));
  });

  it('reports an unknown alias with a suggestion and its line', () => {
    const c = compile(page('[Elon](@muks)', `  musk: graph://${E}`));
    expect(c.errors).toHaveLength(1);
    expect(c.errors[0].message).toMatch(/@muks is not in the frontmatter links table — did you mean @musk\?/);
    expect(c.errors[0].line).toBe(7);
  });

  it('rejects a malformed graph:// link in the links table', () => {
    const c = compile(page('text', '  bad: graph://not-an-id'));
    expect(c.errors[0]?.message).toMatch(/links\.bad: "graph:\/\/not-an-id" is not a link/);
  });

  it('flags a space link used where a claim is needed', () => {
    const c = compile(page('{% claim-card "@ai" /%}', `  ai: graph://space/${S}`));
    expect(c.errors[0]?.message).toMatch(/is a space link, but this place needs a claim/);
  });

  it('does not check inline code for links: the starter page validates clean', async () => {
    const { starterMarkdocSource } = await import('../starter');
    const r = await validateMarkdoc(starterMarkdocSource({ title: 'T', spaceId: S }), { online: false });
    expect(r.errors).toEqual([]);
    const bad = await validateMarkdoc(page('Use `[x](@nope)` like [this](@nope).'), { online: false });
    expect(bad.errors.length).toBeGreaterThan(0);
  });

  it('suggests the right tag and attribute names', async () => {
    const r = await validateMarkdoc(
      page('{% stat "12" colour="primary" /%}\n\n{% sectoin "x" %}\nhi\n{% /sectoin %}'),
      {
        online: false,
      }
    );
    const messages = r.errors.map(e => formatIssue('ERROR', e)).join('\n');
    expect(messages).toMatch(/colour \(did you mean color\?\)/);
    expect(messages).toMatch(/sectoin/);
    expect(r.ok).toBe(false);
  });

  it('warns once that new entities are not created on publish, without blocking it', async () => {
    const r = await validateMarkdoc(
      page(
        '[Apptronik](graph://new/apptronik) and [Figure](graph://new/figure)\n\n{% new-entity "apptronik" label="Apptronik" /%}\n\n{% new-entity "figure" label="Figure" /%}'
      ),
      { online: false }
    );
    const warnings = r.warnings.filter(w => /will not be created when you publish/.test(w.message));
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toMatch(/2 new entities \(Apptronik, Figure\)/);
    expect(warnings[0].line).toBeGreaterThan(0);
    expect(r.ok).toBe(true);
  });

  it('accepts link preview front matter, and warns (not errors) about a bad card', () => {
    const ok = compile(
      '---\ntitle: T\ndescription: One line.\ncard: { eyebrow: AI, stat: { value: 3, label: x } }\n---\n\nHi\n'
    );
    expect([ok.errors, ok.warnings]).toEqual([[], []]);
    const bad = compile('---\ntitle: T\ndescription: 4\ncard: { image: "http://x", size: big }\n---\n\nHi\n');
    expect(bad.errors).toEqual([]);
    expect(bad.warnings.map(w => w.message)).toEqual([
      'description must be text (the link preview summary)',
      'unknown card key "size" (allowed: eyebrow, stat, image)',
      'card.image must be an ipfs:// image URL',
    ]);
  });

  it('shows the page header (title and subtitle) unless the page opens with a hero', () => {
    const fm = '---\ntitle: Water\nsubtitle: The short version\n---\n\n';
    const hero = '{% band "dark" %}\n{% hero "Do datacenters use water?" %}\nYes.\n{% /hero %}\n{% /band %}';
    expect(compile(fm + hero).doc.tree.props).toBeUndefined();
    expect(compile(fm + hero.replace(/\{% \/?band[^%]*%\}\n?/g, '')).doc.tree.props).toBeUndefined();
    expect(compile(fm + '{% band %}\n{% section "Start" %}\nHi\n{% /section %}\n{% /band %}').doc.tree.props).toEqual({
      title: 'Water',
      subtitle: 'The short version',
    });
    expect(compile('---\ntitle: Only a title\n---\n\nHello there.').doc.tree.props).toEqual({ title: 'Only a title' });
  });

  it('turns an unclosed tag into an error rather than text', () => {
    const c = compile(page('{% section "x" %}\nhello'));
    expect(c.errors.length).toBeGreaterThan(0);
  });
});

describe('table cells with a formatted value', () => {
  it('keep the pipe of {{x | format}} inside the cell', () => {
    const { doc, errors } = compile(
      '---\nvalues:\n  a: 1234.5\n---\n\n{% table %}\n| Est | Per year |\n|---|---:|\n| A | {{a | number}} L |\n| B | {{ a|integer }} |\n{% /table %}\n\nProse {{a | compact}} | here.\n'
    );
    expect(errors).toEqual([]);
    expect(doc.tree.children?.[0].props).toMatchObject({
      data: [
        { Est: 'A', 'Per year': '{{a | number}} L' },
        { Est: 'B', 'Per year': '{{ a|integer }}' },
      ],
    });
    expect(doc.tree.children?.[1].props).toEqual({ text: 'Prose {{a | compact}} | here.' });
  });
});

describe('eval-r2 example pages', () => {
  const files = readdirSync(FIXTURES).filter(f => f.endsWith('.mdoc'));
  // t1 queries the bundled fixture dataset, as the dev route does.
  beforeEach(() => provideFixtureData(FIXTURE_DATA));
  afterEach(() => provideFixtureData(null));

  it('has all eight pages', () => {
    expect(files).toHaveLength(8);
  });

  it.each(files)('%s validates offline with no errors', async file => {
    const source = readFileSync(path.join(FIXTURES, file), 'utf8');
    const r = await validateMarkdoc(source, { online: false });
    expect(r.errors.map(e => formatIssue('ERROR', e))).toEqual([]);
    expect(collectRefs(r.compiled.doc).length).toBeGreaterThan(0);
  });
});

describe('fixture data in a real page', () => {
  it('is an error at its line when no fixture data is provided', async () => {
    const source = readFileSync(path.join(FIXTURES, 't1.mdoc'), 'utf8');
    const r = await validateMarkdoc(source, { online: false });
    const fixtureErrors = r.errors.filter(e => e.message === FIXTURES_UNAVAILABLE);
    expect(fixtureErrors.length).toBeGreaterThan(0);
    expect(fixtureErrors.every(e => typeof e.line === 'number')).toBe(true);
  });

  it('rejects a fixture query at its line', async () => {
    const source = page('Text.\n\n{% query "water" fixture="datacenters-water" /%}');
    const r = await validateMarkdoc(source, { online: false });
    expect(r.errors).toContainEqual(expect.objectContaining({ message: FIXTURES_UNAVAILABLE, line: 7 }));
  });
});

describe('layout warnings', () => {
  const C = 'c'.repeat(32);
  const layout = `---
title: Layout
links:
  m: graph://claim/${C}
---

{% band %}
{% hero "Title" %}
Lede.
{% image src="https://example.org/a.png" /%}
{% /hero %}
{% /band %}

{% band %}
{% stat-row %}
{% stat value=1 label="One" /%}
{% /stat-row %}

{% stat-row %}
{% stat value=2 label="Two" /%}
{% /stat-row %}

{% columns %}
Left.
---
{% /columns %}

{% claim-vote "@m" /%}
{% claim-vote "@m" /%}
{% claim-vote "@m" /%}
{% /band %}
`;

  it('warn, with a fix, about same-tone bands, an empty column, a hero image with no height, a second stat-row and a third vote', () => {
    const { doc, errors } = compile(layout);
    expect(errors).toEqual([]);
    const messages = validateStatic(doc).warnings.map(w => w.message);
    expect(messages).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/same tone \("light"\).*merge them/),
        expect.stringMatching(/column is empty/),
        expect.stringMatching(/image in the hero with no height.*height=/),
        expect.stringMatching(/second stat-row/),
        expect.stringMatching(/third claim-vote/),
      ])
    );
    expect(validateStatic(doc).errors).toEqual([]);
  });

  it('stay quiet on a page that follows the layout rules', () => {
    const { doc } = compile(`---
title: Fine
---

{% band "dark" %}
{% hero "Title" %}Lede.{% /hero %}
{% /band %}

{% band %}
Text.
{% /band %}
`);
    expect(validateStatic(doc).warnings).toEqual([]);
  });
});

describe('column ratio', () => {
  const two = (attrs: string) => `---
title: Cols
---

{% columns ${attrs} %}
Left.
---
Right.
{% /columns %}
`;

  it('compiles and passes validation for two columns', () => {
    const { doc, errors } = compile(two('ratio="2:1"'));
    expect(errors).toEqual([]);
    expect(doc.tree.children?.[0]).toMatchObject({ type: 'Columns', props: { ratio: '2:1' } });
    expect(validateStatic(doc).warnings).toEqual([]);
  });

  it('rejects an unknown ratio', () => {
    const { doc, errors } = compile(two('ratio="5:1"'));
    expect([...errors, ...validateStatic(doc).errors].map(e => e.message).join()).toMatch(/1:1|2:1/);
  });

  it('warns when widths are also given', () => {
    const { doc } = compile(two('ratio="2:1" widths=[1, 1]'));
    expect(validateStatic(doc).warnings.map(w => w.message)).toContain('both ratio and widths: widths wins; keep one');
  });
});

describe('unlinked-name candidates', () => {
  const names = (body: string) =>
    candidates(
      compile(`---
links:
  gh: graph://fact/${'a'.repeat(32)}/${'b'.repeat(32)}
---

${body}
`)
    ).map(c => c.name);

  it('skip month and day abbreviations and common short tokens', () => {
    expect(names('Released on 3 Nov 2025 by the CEO of Acme Robotics, on a Tue.')).toEqual(['Acme Robotics']);
  });

  it('count a name just before an empty-label fact link as linked', () => {
    expect(names('Read his GitHub [](@gh) and the GitHub account [](@gh) daily.')).toEqual([]);
  });

  it('still flag the same name elsewhere in prose', () => {
    expect(names('He moved the code to GitHub last year.')).toEqual(['GitHub']);
  });
});

describe('web sources', () => {
  it('warn when [^] points at a web URL, saying to use a plain link or the sources block', async () => {
    const r = await validateMarkdoc('---\ntitle: W\n---\n\nIt uses little water.[^](https://example.org/report)\n', {
      online: false,
    });
    expect(r.warnings.find(w => /cites only Geo links/.test(w.message))).toMatchObject({ line: 5 });
    expect(r.errors).toEqual([]);
  });

  it('accept a plain web link and the sources block quietly', async () => {
    const r = await validateMarkdoc(
      '---\ntitle: W\n---\n\nThe [2024 report](https://example.org/report) says so.\n\n{% sources items=[{label: "2024 report", url: "https://example.org/report"}] /%}\n',
      { online: false }
    );
    expect(r.errors).toEqual([]);
    expect(r.warnings.filter(w => /cites only Geo links/.test(w.message))).toEqual([]);
  });
});
