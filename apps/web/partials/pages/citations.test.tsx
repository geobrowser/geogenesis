import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ClaimInfo, FactInfo, Row, SpaceInfo } from '~/core/pages/geo';
import { normalizeId } from '~/core/pages/geo';
import { compile } from '~/core/pages/markdoc/compile';
import { citationNumbers } from '~/core/pages/runtime/citations';
import { collectRefs } from '~/core/pages/runtime/refs';
import { stanceCount } from '~/core/pages/runtime/stance';
import { validateStatic } from '~/core/pages/runtime/validate';

import { splitHeadline } from './kit/Split';
import { RenderPage, computeValues } from './render-page';

const id = (c: string) => c.repeat(32);
const S = id('5');
const C1 = id('1');
const C2 = id('2');
const PAPER = id('3');
const MUSK = id('4');
const ENT = id('6');
const PROP = id('7');

const row = (rid: string, name: string, extra: Partial<Row> = {}): Row => ({
  id: rid,
  name,
  spaceIds: [S],
  types: [],
  values: {},
  valuesById: {},
  relations: {},
  relationsById: {},
  fieldNames: {},
  ...extra,
});
const claim = (cid: string, statement: string, n: [number, number]): ClaimInfo => ({
  id: cid,
  statement,
  description: null,
  spaceIds: [S],
  isClaim: true,
  topics: [],
  sources: [{ id: PAPER, name: 'Water use report' }],
  supporting: Array.from({ length: n[0] }, (_, i) => ({ id: id('a') + i, name: `for ${i}` })),
  opposing: Array.from({ length: n[1] }, (_, i) => ({ id: id('b') + i, name: `against ${i}` })),
  supports: [],
  opposes: [],
  row: row(cid, statement),
});

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('~/core/pages/geo', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/pages/geo')>()),
  runQuery: async () => [],
  getClaim: async (cid: string) =>
    cid === C1 ? claim(C1, 'Datacenters use little water', [3, 2]) : claim(C2, 'Cooling is the main draw', [0, 1]),
  getFact: async (): Promise<FactInfo> => ({
    entity: { id: ENT, name: 'Meta Hyperion' },
    property: { id: PROP, name: 'Power capacity', dataType: 'NUMBER' },
    spaceId: S,
    kind: 'value',
    value: 5000,
    unit: 'MW',
    bySpace: [{ spaceId: S, value: 5000 }],
  }),
  getEntities: async (ids: string[]) =>
    new Map(
      ids.map(e => [
        e,
        e === PAPER
          ? row(PAPER, 'Water use report', {
              types: [{ id: id('8'), name: 'Paper' }],
              values: { 'Web URL': 'https://example.org/water.pdf', 'Publish date': '2024-06-01' },
              relations: { Publisher: [{ id: id('9'), name: 'LBNL' }] },
            })
          : row(e, e === MUSK ? 'Elon Musk' : 'Meta Hyperion'),
      ])
    ),
  getSpaces: async (ids: string[]) =>
    new Map<string, SpaceInfo>(
      ids.map(s => [s, { id: s, name: 'AI', type: 'COMMUNITY', description: null, pageId: null }])
    ),
}));

afterEach(cleanup);

const source = `---
title: Water
links:
  c1: graph://claim/${C1}
  c2: graph://claim/${C2}
  power: graph://fact/${ENT}/${PROP}?s=${S}
  paper: graph://${PAPER}?s=${S}
  musk: graph://${MUSK}
---

{% band %}
{% section "Start" %}
First [claim one](@c1), then [](@power). Plain [Musk](@musk). A source.[^](@paper) Again [claim one](@c1) and [two](@c2).
{% /section %}
{% claim-card "@c2" /%}
{% /band %}

{% band %}
{% references /%}
{% /band %}
`;

describe('citation numbers', () => {
  it('numbers claims, facts and [^] cites in order of first use; repeats keep their number', () => {
    const numbers = citationNumbers(compile(source).doc);
    expect([...numbers]).toEqual([
      [`claim:${C1}`, 1],
      [`fact:${ENT}/${PROP}@${S}`, 2],
      [`entity:${PAPER}`, 3],
      [`claim:${C2}`, 4],
    ]);
  });

  it('leaves plain entity and space links unnumbered', () => {
    const numbers = citationNumbers(compile(source).doc);
    expect(numbers.has(`entity:${MUSK}`)).toBe(false);
  });

  it('is the same on every compile of the same source', () => {
    expect([...citationNumbers(compile(source).doc)]).toEqual([...citationNumbers(compile(source).doc)]);
  });

  it('numbers stats and fact-cards, and a card cited first takes number 1', () => {
    const doc = compile(`---
links:
  c1: graph://claim/${C1}
  power: graph://fact/${ENT}/${PROP}?s=${S}
---

{% stat fact="@power" label="Power" /%}

Later [claim](@c1).
`).doc;
    expect([...citationNumbers(doc).values()]).toEqual([1, 2]);
    expect(citationNumbers(doc).get(`fact:${ENT}/${PROP}@${S}`)).toBe(1);
  });
});

async function renderPage() {
  const view = render(<RenderPage doc={compile(source).doc} />);
  await screen.findByText('Datacenters use little water', { selector: '.g-citations a' });
  return view;
}

describe('citations on the page', () => {
  it('shows matching superscripts in the text and the card', async () => {
    const { container } = await renderPage();
    const marks = [...container.querySelectorAll('.g-cite')].map(a => [a.textContent, a.getAttribute('href')]);
    expect(marks).toEqual([
      ['1', '#ref-1'],
      ['2', '#ref-2'],
      ['3', '#ref-3'],
      ['1', '#ref-1'],
      ['4', '#ref-4'],
      ['4', '#ref-4'],
    ]);
    expect(container.querySelector('.g-cite')?.getAttribute('aria-describedby')).toBe('ref-1');
  });

  it('lists every citation once, numbered to match, with the space and a link back', async () => {
    const { container } = await renderPage();
    const items = [...container.querySelectorAll('.g-citations > li')];
    expect(items.map(li => li.id)).toEqual(['ref-1', 'ref-2', 'ref-3', 'ref-4']);
    expect(items.map(li => li.querySelector('.kind')?.textContent)).toEqual(['Claim', 'Fact', 'Paper', 'Claim']);
    expect(items[1].textContent).toContain('Meta Hyperion · Power capacity: 5,000 MW');
    expect(items[2].textContent).toContain('LBNL');
    expect(items.every(li => li.querySelector('.sp')?.textContent === 'AI')).toBe(true);
    expect(items.every(li => li.querySelector('a.back'))).toBe(true);
    // plain links stay in "Also linked", unnumbered
    const also = container.querySelector('.g-refs .groups');
    expect(also?.textContent).toContain('Elon Musk');
    expect(also?.querySelector('.n')).toBeNull();
  });

  it("keeps a claim-card's motion, which is linked but not cited, in Also linked", async () => {
    const page = source
      .replace('{% claim-card "@c2" /%}', '{% claim-card "@c2" of="@motion" /%}')
      .replace('  musk:', `  motion: graph://claim/${id('c')}\n  musk:`);
    const { container } = render(<RenderPage doc={compile(page).doc} />);
    await screen.findByText('Datacenters use little water', { selector: '.g-citations a' });
    expect(container.querySelectorAll('.g-citations > li')).toHaveLength(4);
    expect(container.querySelector('.g-refs .groups')?.textContent).toContain('Cooling is the main draw');
  });

  it('back link scrolls to the first use', async () => {
    const { container } = await renderPage();
    const first = container.querySelector<HTMLElement>('[data-cite="1"]')!;
    const scroll = vi.fn();
    first.scrollIntoView = scroll;
    fireEvent.click(container.querySelector('#ref-1 a.back')!);
    expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
    expect(document.activeElement).toBe(first);
    // focus lands on the number without reopening its popover
    expect(container.querySelector('.g-cite-pop')).toBeNull();
  });

  it('back link jumps without animation under prefers-reduced-motion', async () => {
    const had = window.matchMedia;
    window.matchMedia = (q: string) => ({ matches: q.includes('reduce'), media: q }) as MediaQueryList;
    try {
      const { container } = await renderPage();
      const first = container.querySelector<HTMLElement>('[data-cite="1"]')!;
      const scroll = vi.fn();
      first.scrollIntoView = scroll;
      fireEvent.click(container.querySelector('#ref-1 a.back')!);
      expect(scroll).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' });
    } finally {
      window.matchMedia = had;
    }
  });

  const openPopover = async (container: HTMLElement, num: number) => {
    const mark = container.querySelector<HTMLElement>(`[data-cite="${num}"]`)!;
    await act(async () => mark.focus());
    return within(container.querySelector<HTMLElement>('.g-cite-pop')!);
  };

  it('claim popover: statement, for and against counts, space, open in Geo', async () => {
    const { container } = await renderPage();
    const pop = await openPopover(container, 1);
    expect(pop.getByText('Claim')).toBeTruthy();
    expect(pop.getByText('Datacenters use little water')).toBeTruthy();
    expect(pop.getByText('3 for · 2 against · 1 source')).toBeTruthy();
    expect(pop.getByText('AI')).toBeTruthy();
    expect(pop.getByText('Open in Geo').closest('a')?.getAttribute('href')).toContain(C1);
  });

  it('fact popover: entity, property, value and space', async () => {
    const { container } = await renderPage();
    const pop = await openPopover(container, 2);
    expect(pop.getByText('Fact')).toBeTruthy();
    expect(pop.getByText('Meta Hyperion')).toBeTruthy();
    expect(pop.getByText('Power capacity')).toBeTruthy();
    expect(pop.getByText('5,000 MW')).toBeTruthy();
    expect(pop.getByText('AI')).toBeTruthy();
  });

  it('source popover: title, publisher, date and URL', async () => {
    const { container } = await renderPage();
    const pop = await openPopover(container, 3);
    expect(pop.getByText('Paper')).toBeTruthy();
    expect(pop.getByText('Water use report')).toBeTruthy();
    expect(pop.getByText('LBNL · 2024-06-01')).toBeTruthy();
    expect(container.querySelector('.g-cite-pop a[href="https://example.org/water.pdf"]')).toBeTruthy();
  });

  it('opens inside the page root (theme and kit styles apply) and closes on Escape', async () => {
    const { container } = await renderPage();
    await openPopover(container, 1);
    expect(container.querySelector('.geo-page .g-cite-pop')).toBeTruthy();
    const mark = container.querySelector<HTMLElement>('[data-cite="1"]')!;
    expect(mark.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(mark, { key: 'Escape' });
    expect(container.querySelector('.g-cite-pop')).toBeNull();
  });
});

describe('entities not in Geo yet', () => {
  const page = `---
title: New
---

{% new-entity "acme" label="Acme Robotics" description="Robot maker" /%}

Made by [Acme](graph://new/acme).

{% references /%}
`;

  it('read as plain words to readers: no draft chip, no "not in Geo" list', async () => {
    const { container } = render(<RenderPage doc={compile(page).doc} />);
    await screen.findByText('Acme');
    expect(container.querySelector('.g-new')).toBeNull();
    expect(container.textContent).not.toMatch(/not in Geo yet/i);
  });

  it('show as draft chips in the editor preview', async () => {
    const { container } = render(<RenderPage doc={compile(page).doc} draft />);
    await screen.findByText('Acme');
    expect(container.querySelector('.g-new')?.textContent).toBe('Acme');
  });
});

describe('motion counts', () => {
  // C1 has 3 supporting and 2 opposing (outgoing argument lists and incoming stance links, merged)
  const page = `---
title: Counts
links:
  motion: graph://claim/${C1}
---

{% value "forN" claim="@motion" count="supporting" /%}
{% value "againstN" claim="@motion" count="opposing" /%}

{% chart "bar" title="Claims filed" %}
| Side | Claims |
|---|---:|
| For | {{forN}} |
| Against | {{againstN}} |
{% /chart %}

For: {{forN}}. Against: {{againstN}}.

{% claim-card "@motion" /%}
`;

  it('compile a stance value from claim + count', () => {
    const { doc, errors } = compile(page);
    expect(errors).toEqual([]);
    expect(doc.values?.forN).toEqual({ claim: C1, count: 'supporting' });
  });

  it('take the same form in frontmatter values, with a links alias', () => {
    const { doc, errors } = compile(`---
links:
  motion: graph://claim/${C1}
values:
  forN: { claim: "@motion", count: supporting }
---

{{forN}} for.
`);
    expect(errors).toEqual([]);
    expect(doc.values?.forN).toEqual({ claim: C1, count: 'supporting' });
  });

  it('give values the same numbers the claim card shows', async () => {
    const { container } = render(<RenderPage doc={compile(page).doc} />);
    await screen.findByText('For: 3. Against: 2.');
    expect(container.textContent).toMatch(/3 supporting.*2 opposing/);
  });

  it('count with stanceCount, which the card and cite also use', () => {
    const c = claim(C1, 'x', [4, 1]);
    expect(stanceCount(c, 'supporting')).toBe(4);
    expect(computeValues(compile(page).doc, {}, {}, new Map([[C1, c]]))).toMatchObject({ forN: 4, againstN: 1 });
  });
});

describe('references on phones', () => {
  const narrow = (on: boolean) => {
    const had = window.matchMedia;
    window.matchMedia = (q: string) => ({ matches: on && q.includes('max-width'), media: q }) as MediaQueryList;
    return () => void (window.matchMedia = had);
  };

  it('collapse "Also linked" behind a count; the numbered list stays open', async () => {
    const restore = narrow(true);
    try {
      const { container } = await renderPage();
      const also = container.querySelector<HTMLDetailsElement>('details.g-also')!;
      expect(also.open).toBe(false);
      expect(also.querySelector('summary')?.textContent).toMatch(/Also linked \(\d+\)/);
      expect(container.querySelector('#ref-1')?.closest('details.g-also')).toBeNull();
    } finally {
      restore();
    }
  });

  it('open a collapsed group when a link points into it', async () => {
    const restore = narrow(true);
    try {
      const { container } = await renderPage();
      const also = container.querySelector<HTMLDetailsElement>('details.g-also')!;
      also.querySelector('li')!.id = 'linked-musk';
      const a = document.createElement('a');
      a.href = '#linked-musk';
      container.appendChild(a);
      fireEvent.click(a);
      expect(also.open).toBe(true);
    } finally {
      restore();
    }
  });

  it('keep the plain heading on wider screens', async () => {
    const restore = narrow(false);
    try {
      const { container } = await renderPage();
      expect(container.querySelector('details.g-also')).toBeNull();
      expect(container.querySelector('h4.g-refs-also')?.textContent).toBe('Also linked');
    } finally {
      restore();
    }
  });
});

describe('columns', () => {
  it('lay two columns out by ratio', async () => {
    const { container } = render(
      <RenderPage
        doc={
          compile(`---
title: Cols
---

{% columns ratio="2:1" %}
Left.
---
Right.
{% /columns %}
`).doc
        }
      />
    );
    await screen.findByText('Left.');
    expect(container.querySelector<HTMLElement>('.g-columns')!.style.gridTemplateColumns).toBe(
      'minmax(0, 2fr) minmax(0, 1fr)'
    );
  });
});

describe('split bar', () => {
  // C1 has 3 supporting and 2 opposing, as in the motion counts above
  const page = (attrs = '') => `---
title: Split
links:
  motion: graph://claim/${C1}
---

{% split "@motion" ${attrs} /%}

{% claim-card "@motion" /%}
`;

  it('shows the same counts as the claim card, split at the supporting share', async () => {
    const { container } = render(<RenderPage doc={compile(page()).doc} />);
    const bar = await screen.findByRole('img', { name: '3 supporting, 2 opposing (arguments filed in geo)' });
    expect(bar.querySelector<HTMLElement>('.for')!.style.width).toBe('60%');
    expect(container.querySelector('.g-split .ends')?.textContent).toBe('3 SupportingOpposing 2');
    expect(container.querySelector('.g-split figcaption')?.textContent).toBe('Arguments filed in Geo');
    expect(container.querySelector('.g-claim')?.textContent ?? container.textContent).toMatch(
      /3 supporting.*2 opposing/
    );
  });

  it('adds the margin as a headline and renames the sides', async () => {
    const { container } = render(<RenderPage doc={compile(page('margin=true for="For" against="Against"')).doc} />);
    await screen.findByRole('img', { name: '3 for, 2 against (arguments filed in geo)' });
    expect(container.querySelector('.g-split .headline')?.textContent).toBe('For ahead by 1 argument');
  });

  it('takes an author caption over the default', async () => {
    const { container } = render(<RenderPage doc={compile(page('caption="Claims for and against"')).doc} />);
    await screen.findByRole('img', { name: /claims for and against/ });
    expect(container.querySelector('.g-split figcaption')?.textContent).toBe('Claims for and against');
  });

  it('words ties and empty claims', () => {
    expect(splitHeadline(4, 4, 'Supporting', 'Opposing')).toBe('Evenly split, 4 arguments each');
    expect(splitHeadline(0, 0, 'Supporting', 'Opposing')).toBe('No arguments yet');
    expect(splitHeadline(2, 7, 'Supporting', 'Opposing')).toBe('Opposing ahead by 5 arguments');
    expect(splitHeadline(3, 2, 'Agree', 'Disagree', 'vote')).toBe('Agree ahead by 1 vote');
    expect(splitHeadline(0, 0, 'Agree', 'Disagree', 'vote')).toBe('No votes yet');
  });

  it('validates: needs a claim, takes only its own attributes, and joins the page refs', () => {
    const ok = compile(page());
    expect(ok.errors).toEqual([]);
    expect(validateStatic(ok.doc).errors).toEqual([]);
    expect(collectRefs(ok.doc).some(r => r.kind === 'claim' && normalizeId(r.id) === C1)).toBe(true);
    const bad = compile(page('colour="red"'));
    expect([...bad.errors, ...validateStatic(bad.doc).errors].map(e => e.message).join()).toMatch(/colour/);
    const badCount = compile(page('count="people"'));
    expect([...badCount.errors, ...validateStatic(badCount.doc).errors].map(e => e.message).join()).toMatch(
      /arguments|votes/
    );
    const missing = compile('{% split /%}');
    expect([...missing.errors, ...validateStatic(missing.doc).errors].length).toBeGreaterThan(0);
  });
});
