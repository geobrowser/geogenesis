/**
 * Local stand-in for the inject service (GEO-3862), returning a real GRC-20 edit.
 * `STUB_PORT=8811 bun scripts/inject-stub.ts`, with INJECT_BASE=http://localhost:8811 and
 * INJECT_API_KEY=stub-key on the dev server. STUB_DELAY_MS sets how long a job takes. `POST /stub/fail`
 * and `POST /stub/ok` switch whether jobs that finish from then on fail.
 */
import { SystemIds } from '@geoprotocol/geo-sdk/lite';
import { EditBuilder, encodeEdit, formatId, parseId, randomId } from '@geoprotocol/grc-20';

const PORT = Number(process.env.STUB_PORT ?? 8811);
const DELAY_MS = Number(process.env.STUB_DELAY_MS ?? 20_000);
let fail = process.env.STUB_FAIL === '1';

const T = {
  NEWS_STORY: 'e550fe517e904b2c8fffdf13408f5634',
  ARTICLE: 'a2a5ed0cacef46b1835de457956ce915',
  CLAIM: '96f859efa1ca4b229372c86ad58b694b',
  SOURCES: '49c5d5e1679a4dbdbfd33f618f227c94',
  NOTABLE_CLAIMS: 'e1371bcda7044396adb7ea7ecc8fe3d4',
  WEB_URL: '412ff593e9154012a43d4c27ec5c68b6',
  DESCRIPTION: '9b1f76ff9711404c861e59dc3fa7d037',
  IS_FACTUAL: 'da4a6c1f9d4446f9832ff3b49a4400ef',
  PUBLISH_DATE: '94e43fe8faf241009eb887ab4f999723',
};

const id = (hex: string) => {
  const parsed = parseId(hex);
  if (!parsed) throw new Error(`bad id ${hex}`);
  return parsed;
};

function buildEdit(url: string) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const slug = new URL(url).pathname.split('/').filter(Boolean).pop() ?? host;
  const title =
    slug
      .replace(/[-_]+/g, ' ')
      .replace(/\.\w+$/, '')
      .trim() || host;
  const b = new EditBuilder(randomId()).setName(`Import ${url}`).setCreatedNow();

  const typed = (entity: ReturnType<typeof randomId>, type: string) =>
    b.createRelationSimple(randomId(), entity, id(type), id(SystemIds.TYPES_PROPERTY));

  const story = randomId();
  b.createEntity(story, e =>
    e
      .text(id(SystemIds.NAME_PROPERTY), `[stub] ${title}`)
      .text(id(T.DESCRIPTION), `Stub import of ${host}. Safe to delete.`)
  );
  typed(story, T.NEWS_STORY);

  const sources = [
    { name: `[stub] ${title} | ${host}`, url },
    { name: `[stub] Second outlet on ${title}`, url: `https://example.org/${encodeURIComponent(slug)}` },
  ];
  const sourceIds = sources.map(() => randomId());
  for (const [i, s] of sources.entries()) {
    const sid = sourceIds[i]!;
    b.createEntity(sid, e =>
      e
        .text(id(SystemIds.NAME_PROPERTY), s.name)
        .text(id(T.WEB_URL), s.url)
        .datetime(id(T.PUBLISH_DATE), new Date().toISOString())
    );
    typed(sid, T.ARTICLE);
    b.createRelationSimple(randomId(), story, sid, id(T.SOURCES));
  }

  // The last claim is only in the other outlet's article, so "Find claims" leaves it out.
  for (let i = 1; i <= 5; i++) {
    const cid = randomId();
    b.createEntity(cid, e =>
      e
        .text(id(SystemIds.NAME_PROPERTY), `[stub] Claim ${i} drawn from ${i === 5 ? 'another outlet' : host}`)
        .text(id(T.DESCRIPTION), `What the stub says about claim ${i}.`)
        .boolean(id(T.IS_FACTUAL), i % 2 === 1)
    );
    typed(cid, T.CLAIM);
    b.createRelationSimple(randomId(), story, cid, id(T.NOTABLE_CLAIMS));
    b.createRelationSimple(randomId(), cid, sourceIds[i === 5 ? 1 : 0]!, id(T.SOURCES));
  }
  // An enrich: an update to an entity that isn't the importer's, which must never be published.
  b.updateEntity(randomId(), e => e.setText(id(SystemIds.NAME_PROPERTY), '[stub] must never be published', undefined));
  const edit = b.build();
  return { name: `[stub] ${title}`, data: Buffer.from(encodeEdit(edit)).toString('base64'), opCount: edit.ops.length };
}

// A Bun script; the app tsconfig has no Bun types, so declare the one call it makes.
declare const Bun: { serve(options: { port: number; fetch(req: Request): Promise<Response> | Response }): unknown };

type Job = { url: string; type: string; startedAt: number; edit?: ReturnType<typeof buildEdit> };
const jobs = new Map<string, Job>();

Bun.serve({
  port: PORT,
  async fetch(req: Request) {
    const u = new URL(req.url);
    if (req.method === 'POST' && u.pathname.startsWith('/stub/')) {
      fail = u.pathname === '/stub/fail';
      return Response.json({ fail });
    }
    if (req.headers.get('authorization') !== `Bearer ${process.env.INJECT_API_KEY ?? 'stub-key'}`) {
      return new Response('unauthorized', { status: 401 });
    }
    if (req.method === 'POST' && u.pathname === '/inject') {
      const body = (await req.json()) as { url: string; type: string };
      const jobId = formatId(randomId());
      jobs.set(jobId, { url: body.url, type: body.type, startedAt: Date.now() });
      console.log('job', jobId, body.type, body.url);
      return Response.json({ jobId });
    }
    const m = /^\/(?:admin\/)?inject\/([^/]+)$/.exec(u.pathname);
    if (req.method === 'GET' && m) {
      const job = jobs.get(m[1]);
      if (!job) return new Response('not found', { status: 404 });
      if (Date.now() - job.startedAt < DELAY_MS) return Response.json({ status: 'running' });
      if (fail) return Response.json({ status: 'failed', errors: ['Stub failure: the page could not be fetched.'] });
      const edit = (job.edit ??= buildEdit(job.url));
      return Response.json({ status: 'completed', story: { edit: { encoding: 'grc20-edit-v2-base64', ...edit } } });
    }
    return new Response('not found', { status: 404 });
  },
});
console.log(`inject stub on :${PORT}, delay ${DELAY_MS} ms${fail ? ', failing' : ''}`);
