/**
 * Reports where a Topic page's drawn Claims order differs from its pure order (GEO-3939, FYI only).
 *
 * The pure order is `computeTopicClaimOrder` on reads that have all landed (the parity target). The
 * page can draw something else: on a server-rendered first visit it freezes its order before the
 * linked claims arrive and appends them after their group, and it adds the viewer's own claims. This
 * says how often, so those differences are known before T2 starts comparing against gaia.
 *
 *   bun scripts/topic-claims-parity.ts --browser-only --json --extra 5 > /tmp/pure.json
 *   node scripts/topic-claims-displayed.mjs --base <web origin> --pure /tmp/pure.json [--limit 5] [--channel chrome]
 *
 * `--base` is a web app reading the same graph as the pure order (testnet), e.g. a PR preview.
 * Needs `playwright` resolvable: run it from the main checkout with mise's Node, not a bun worktree.
 */
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const base = arg('base');
const purePath = arg('pure');
const limit = Number(arg('limit') ?? 5);
if (!base || !purePath) {
  console.error(
    'node scripts/topic-claims-displayed.mjs --base <web origin> --pure <parity --json output> [--limit 5]'
  );
  process.exit(2);
}

const pairs = JSON.parse(readFileSync(purePath, 'utf8'))
  .filter(pair => Array.isArray(pair.browser) && pair.browser.length > 0)
  .slice(0, limit);

const hexOf = id => id.replace(/-/g, '').toLowerCase();

// `--channel chrome` uses the installed Chrome when Playwright's own browser build is missing.
const browser = await chromium.launch(arg('channel') ? { channel: arg('channel') } : {});
try {
  for (const pair of pairs) {
    const page = await browser.newPage();
    const url = `${base.replace(/\/$/, '')}/space/${pair.spaceId}/${pair.topicId}`;
    try {
      // Not 'networkidle': the app keeps connections open, so it never goes idle.
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
      await page.waitForSelector('section#claims', { timeout: 45_000 });
      // Every read settled: votes and linked claims land after the first paint.
      await page.waitForTimeout(10_000);
      const hrefs = await page.$$eval('section#claims a[data-geo-analytics-label="Template claim row"]', links =>
        links.map(link => link.getAttribute('href') ?? '')
      );
      const drawn = hrefs.map(href => hexOf(href.split('?')[0].split('/').pop() ?? ''));
      const pure = pair.browser.map(row => row.id).slice(0, drawn.length);
      const at = pure.findIndex((id, index) => id !== drawn[index]);
      if (at === -1) {
        console.log(`same     ${pair.topicId}:${pair.spaceId} (${drawn.length} drawn)`);
      } else {
        const row = pair.browser[at];
        console.log(
          `differs  ${pair.topicId}:${pair.spaceId} at ${at + 1}: drawn ${drawn[at]}, pure ${row.id} (${row.source}/${row.group})`
        );
      }
    } catch (error) {
      console.log(`error    ${pair.topicId}:${pair.spaceId}: ${String(error).slice(0, 200)}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
