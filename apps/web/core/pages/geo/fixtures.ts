/**
 * FIXTURE DATA — NOT FROM GEO.
 *
 * The live graph has no Measurement/Source dataset for the gold-standard page ("Datacenters and
 * Water"), so this simulates one locally in the shape ANALYSIS.md §5 proposes. Numbers come from
 * the gold-standard page; source titles/URLs are approximate (publisher home pages). Every id
 * starts with "fixture:" and every row lives in space "fixture", so it can never be mistaken for
 * graph data. Query it with `{ "fixture": "datacenters-water", ... }`.
 */
import type { EntityRef, Row, Scalar } from './types';

export const FIXTURE_SPACE = 'fixture';

const T_MEASUREMENT: EntityRef = { id: 'fixture:type-measurement', name: 'Measurement' };
const T_SOURCE: EntityRef = { id: 'fixture:type-source', name: 'Source' };
const T_ORG: EntityRef = { id: 'fixture:type-organization', name: 'Organization' };

// relation/property ids for the fixture schema
export const FixtureIds = {
  types: { measurement: T_MEASUREMENT.id, source: T_SOURCE.id, organization: T_ORG.id },
  props: {
    value: 'fixture:prop-value',
    low: 'fixture:prop-value-low',
    high: 'fixture:prop-value-high',
    unit: 'fixture:prop-unit',
    period: 'fixture:prop-period',
    year: 'fixture:prop-year',
    qualifier: 'fixture:prop-qualifier',
    kind: 'fixture:prop-estimate-kind',
    url: 'fixture:prop-web-url',
    published: 'fixture:prop-published',
  },
  rels: {
    subject: 'fixture:rel-subject',
    metric: 'fixture:rel-metric',
    place: 'fixture:rel-place',
    sources: 'fixture:rel-sources',
    publisher: 'fixture:rel-publisher',
  },
};
const P = FixtureIds.props;
const R = FixtureIds.rels;
const NAMES: Record<string, string> = {
  [P.value]: 'Value',
  [P.low]: 'Value low',
  [P.high]: 'Value high',
  [P.unit]: 'Unit',
  [P.period]: 'Period',
  [P.year]: 'Year',
  [P.qualifier]: 'Qualifier',
  [P.kind]: 'Estimate kind',
  [P.url]: 'Web URL',
  [P.published]: 'Publish date',
  [R.subject]: 'Subject',
  [R.metric]: 'Metric',
  [R.place]: 'Place',
  [R.sources]: 'Sources',
  [R.publisher]: 'Publisher',
  'fixture:rel-types': 'Types',
};

const ref = (slug: string, name: string): EntityRef => ({ id: `fixture:${slug}`, name });

function row(
  slug: string,
  name: string,
  type: EntityRef,
  vals: Record<string, Scalar>,
  rels: Record<string, EntityRef[]>,
  description?: string
): Row {
  const valuesById: Record<string, Scalar> = {};
  const values: Record<string, Scalar> = {};
  const relationsById: Record<string, EntityRef[]> = { 'fixture:rel-types': [type] };
  const relations: Record<string, EntityRef[]> = { Types: [type] };
  for (const [k, v] of Object.entries(vals)) {
    if (v == null) continue;
    valuesById[k] = v;
    values[NAMES[k]] = v;
  }
  for (const [k, v] of Object.entries(rels)) {
    relationsById[k] = v;
    relations[NAMES[k]] = v;
  }
  return {
    id: `fixture:${slug}`,
    name,
    description: description ?? null,
    spaceIds: [FIXTURE_SPACE],
    types: [type],
    values,
    valuesById,
    relations,
    relationsById,
    fieldNames: { ...NAMES },
  };
}

// --- organizations / places / subjects / metrics (referenced entities)
const org = {
  lbnl: ref('org-lbnl', 'Lawrence Berkeley National Laboratory'),
  itif: ref('org-itif', 'ITIF'),
  nevada: ref('org-nevada', 'Nevada Legislature'),
  google: ref('org-google', 'Google'),
  openai: ref('org-openai', 'OpenAI'),
  ucr: ref('org-ucr', 'UC Riverside'),
  opb: ref('org-opb', 'OPB'),
  mdpi: ref('org-mdpi', 'MDPI'),
  usgs: ref('org-usgs', 'USGS'),
  gcsaa: ref('org-gcsaa', 'GCSAA'),
  epa: ref('org-epa', 'US EPA'),
  ajc: ref('org-ajc', 'Atlanta Journal-Constitution'),
};
const place = {
  us: ref('place-us', 'United States'),
  dalles: ref('place-the-dalles', 'The Dalles, Oregon'),
  newton: ref('place-newton-county', 'Newton County, Georgia'),
};
const subj = {
  dc: ref('subj-us-datacenters', 'US datacenters'),
  dcPower: ref('subj-us-datacenter-power', 'Power generation for US datacenters'),
  golf: ref('subj-us-golf', 'US golf courses'),
  irrigation: ref('subj-us-irrigation', 'US crop irrigation'),
  home: ref('subj-us-household', 'Average US household'),
  prompt: ref('subj-ai-text-prompt', 'AI text prompt'),
  dallesDc: ref('subj-google-the-dalles', 'Google datacenters in The Dalles'),
  facility: ref('subj-large-datacenter', 'Large datacenter facility'),
  infra: ref('subj-water-infrastructure', 'US water infrastructure for datacenters'),
  newtonDc: ref('subj-newton-proposed-dc', 'Proposed datacenter, Newton County'),
  freshwater: ref('subj-us-freshwater', 'US freshwater use'),
};
const metric = {
  consumption: ref('metric-consumption', 'Water consumption'),
  withdrawal: ref('metric-withdrawal', 'Water withdrawal'),
  applied: ref('metric-applied', 'Water applied'),
  cost: ref('metric-cost', 'Infrastructure cost'),
  share: ref('metric-share', 'Share of water use'),
};

// --- sources (12)
const S = (slug: string, name: string, publisher: EntityRef, url: string, date: string) =>
  row(slug, name, T_SOURCE, { [P.url]: url, [P.published]: date }, { [R.publisher]: [publisher] });
const sources = [
  S(
    'src-lbnl-2024',
    '2024 United States Data Center Energy Usage Report',
    org.lbnl,
    'https://eta.lbl.gov/',
    '2024-12-01'
  ),
  S('src-itif-2024', 'Datacenter water use in context', org.itif, 'https://itif.org/', '2024-06-01'),
  S(
    'src-nevada-2024',
    'Data centers and water: legislative briefing',
    org.nevada,
    'https://www.leg.state.nv.us/',
    '2024-03-01'
  ),
  S(
    'src-google-2025',
    'Measuring the environmental impact of AI inference',
    org.google,
    'https://cloud.google.com/',
    '2025-08-01'
  ),
  S('src-openai-2025', 'Statement on per-query resource use', org.openai, 'https://openai.com/', '2025-06-01'),
  S('src-ucr-2023', 'Making AI Less "Thirsty"', org.ucr, 'https://arxiv.org/', '2023-04-01'),
  S('src-opb-2024', 'Google’s water use in The Dalles', org.opb, 'https://www.opb.org/', '2024-11-01'),
  S('src-mdpi-2024', 'Water footprint of hyperscale datacenters', org.mdpi, 'https://www.mdpi.com/', '2024-05-01'),
  S('src-usgs-2018', 'Estimated use of water in the United States', org.usgs, 'https://www.usgs.gov/', '2018-06-01'),
  S('src-gcsaa-2022', 'Golf course water use survey', org.gcsaa, 'https://www.gcsaa.org/', '2022-01-01'),
  S('src-epa-2024', 'How we use water', org.epa, 'https://www.epa.gov/', '2024-01-01'),
  S('src-ajc-2025', 'Newton County datacenter water request', org.ajc, 'https://www.ajc.com/', '2025-02-01'),
];
const src = (slug: string) => {
  const s = sources.find(x => x.id === `fixture:${slug}`)!;
  return [{ id: s.id, name: s.name }];
};

// --- measurements
type M = {
  slug: string;
  name: string;
  value?: number;
  low?: number;
  high?: number;
  unit: string;
  period: string;
  year: number;
  qualifier?: string;
  kind?: string;
  subject: EntityRef;
  metric: EntityRef;
  place: EntityRef;
  source: string;
};
const M_: M[] = [
  {
    slug: 'm-onsite-2023',
    name: 'US datacenter on-site water consumption, 2023',
    value: 17.4e9,
    unit: 'gallons',
    period: 'per year',
    year: 2023,
    subject: subj.dc,
    metric: metric.consumption,
    place: place.us,
    source: 'src-lbnl-2024',
  },
  {
    slug: 'm-power-2023',
    name: 'Water for power generation used by US datacenters, 2023',
    value: 211e9,
    unit: 'gallons',
    period: 'per year',
    year: 2023,
    subject: subj.dcPower,
    metric: metric.consumption,
    place: place.us,
    source: 'src-lbnl-2024',
  },
  {
    slug: 'm-onsite-2028',
    name: 'Projected US datacenter on-site water consumption, 2028',
    low: 38e9,
    high: 73e9,
    unit: 'gallons',
    period: 'per year',
    year: 2028,
    kind: 'Projection',
    subject: subj.dc,
    metric: metric.consumption,
    place: place.us,
    source: 'src-lbnl-2024',
  },
  {
    slug: 'm-golf',
    name: 'US golf course water applied',
    value: 760e9,
    unit: 'gallons',
    period: 'per year',
    year: 2022,
    subject: subj.golf,
    metric: metric.applied,
    place: place.us,
    source: 'src-gcsaa-2022',
  },
  {
    slug: 'm-irrigation',
    name: 'US crop irrigation water withdrawn',
    value: 27e12,
    unit: 'gallons',
    period: 'per year',
    year: 2015,
    subject: subj.irrigation,
    metric: metric.withdrawal,
    place: place.us,
    source: 'src-usgs-2018',
  },
  {
    slug: 'm-household',
    name: 'Average US household water use',
    value: 108_750,
    unit: 'gallons',
    period: 'per year',
    year: 2024,
    qualifier: 'approximate',
    subject: subj.home,
    metric: metric.consumption,
    place: place.us,
    source: 'src-epa-2024',
  },
  {
    slug: 'm-freshwater-share',
    name: 'Datacenter share of US freshwater use',
    value: 0.002,
    unit: 'percent',
    period: 'per year',
    year: 2024,
    qualifier: 'approximate',
    subject: subj.freshwater,
    metric: metric.share,
    place: place.us,
    source: 'src-nevada-2024',
  },
  {
    slug: 'm-prompt-company',
    name: 'Water per AI text prompt (company figure)',
    value: 0.26,
    unit: 'mL',
    period: 'per prompt',
    year: 2025,
    kind: 'Company figure',
    subject: subj.prompt,
    metric: metric.consumption,
    place: place.us,
    source: 'src-google-2025',
  },
  {
    slug: 'm-prompt-power',
    name: 'Water per AI text prompt (including power plants)',
    value: 0.8,
    unit: 'mL',
    period: 'per prompt',
    year: 2025,
    kind: 'Including power-plant water',
    subject: subj.prompt,
    metric: metric.consumption,
    place: place.us,
    source: 'src-itif-2024',
  },
  {
    slug: 'm-prompt-high',
    name: 'Water per AI text prompt (high independent estimate)',
    value: 17,
    unit: 'mL',
    period: 'per prompt',
    year: 2023,
    qualifier: 'approximate',
    kind: 'High independent estimate',
    subject: subj.prompt,
    metric: metric.consumption,
    place: place.us,
    source: 'src-ucr-2023',
  },
  {
    slug: 'm-dalles-share-2024',
    name: 'Google share of The Dalles city water, 2024',
    value: 0.33,
    unit: 'percent',
    period: 'per year',
    year: 2024,
    qualifier: 'approximate',
    subject: subj.dallesDc,
    metric: metric.share,
    place: place.dalles,
    source: 'src-opb-2024',
  },
  {
    slug: 'm-dalles-2012',
    name: 'Google water use in The Dalles, 2012',
    value: 104e6,
    unit: 'gallons',
    period: 'per year',
    year: 2012,
    subject: subj.dallesDc,
    metric: metric.consumption,
    place: place.dalles,
    source: 'src-opb-2024',
  },
  {
    slug: 'm-dalles-2024',
    name: 'Google water use in The Dalles, 2024',
    value: 434e6,
    unit: 'gallons',
    period: 'per year',
    year: 2024,
    subject: subj.dallesDc,
    metric: metric.consumption,
    place: place.dalles,
    source: 'src-opb-2024',
  },
  {
    slug: 'm-facility-gpd',
    name: 'Water use of a large datacenter facility',
    low: 1e6,
    high: 5e6,
    unit: 'gallons',
    period: 'per day',
    year: 2024,
    qualifier: 'up to 8M',
    subject: subj.facility,
    metric: metric.consumption,
    place: place.us,
    source: 'src-mdpi-2024',
  },
  {
    slug: 'm-infra-cost',
    name: 'Water infrastructure cost for datacenter growth',
    low: 10e9,
    high: 58e9,
    unit: 'USD',
    period: 'total',
    year: 2030,
    kind: 'Projection',
    subject: subj.infra,
    metric: metric.cost,
    place: place.us,
    source: 'src-ucr-2023',
  },
  {
    slug: 'm-newton-request',
    name: 'Newton County datacenter water request',
    value: 6e6,
    unit: 'gallons',
    period: 'per day',
    year: 2025,
    subject: subj.newtonDc,
    metric: metric.withdrawal,
    place: place.newton,
    source: 'src-ajc-2025',
  },
];
const measurements = M_.map(m =>
  row(
    m.slug,
    m.name,
    T_MEASUREMENT,
    {
      [P.value]: m.value ?? null,
      [P.low]: m.low ?? null,
      [P.high]: m.high ?? null,
      [P.unit]: m.unit,
      [P.period]: m.period,
      [P.year]: m.year,
      [P.qualifier]: m.qualifier ?? null,
      [P.kind]: m.kind ?? null,
    },
    { [R.subject]: [m.subject], [R.metric]: [m.metric], [R.place]: [m.place], [R.sources]: src(m.source) }
  )
);

const orgs = Object.values(org).map(o => row(o.id.slice(8), o.name!, T_ORG, {}, {}));

export const FIXTURES: Record<string, Row[]> = {
  'datacenters-water': [...measurements, ...sources, ...orgs],
};

export function fixtureEntity(id: string): Row | undefined {
  for (const rows of Object.values(FIXTURES)) {
    const r = rows.find(x => x.id === id);
    if (r) return r;
  }
  return undefined;
}
