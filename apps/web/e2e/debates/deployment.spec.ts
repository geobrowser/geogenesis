import { expect, test } from '@playwright/test';

test('keeps the singular and plural space namespaces separate', async ({ request }) => {
  const response = await request.get('/spaces/123/entity?tab=claims&tag=a&tag=b', { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  const location = new URL(response.headers().location);
  expect(location.origin).toBe(process.env.NEXT_PUBLIC_BROWSER_ORIGIN ?? 'https://browser.geobrowser.io');
  expect(location.pathname).toBe('/spaces/123/entity');
  expect(location.searchParams.getAll('tag')).toEqual(['a', 'b']);
  expect(location.searchParams.get('tab')).toBe('claims');

  const singular = await request.get('/space/not-an-id', { maxRedirects: 0 });
  expect(singular.status()).toBe(404);
  expect(singular.headers().location).toBeUndefined();
});

test('preserves recording shares and email settings at the new home', async ({ request }) => {
  const home = await request.get('/?modal=email-settings', { maxRedirects: 0 });
  expect(home.status()).toBe(307);
  expect(home.headers().location).toBe('/explore?modal=email-settings');
  const recording = await request.get('/debates/01a13b2c93b4702384da0926a56c265a?utm_source=x', { maxRedirects: 0 });
  expect(recording.status()).toBe(307);
  const location = new URL(recording.headers().location, 'http://127.0.0.1:4319');
  expect(location.pathname).toBe('/explore');
  expect(location.searchParams.get('entry')).toBe('01a13b2c93b4702384da0926a56c265a');
  expect(location.searchParams.get('utm_source')).toBe('x');
});

test('serves debates discovery metadata and no marketing fallback', async ({ request }) => {
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.ok()).toBe(true);
  expect(await sitemap.text()).toContain('https://debates.geobrowser.io/explore');
  expect(await sitemap.text()).not.toContain('/www/');
  const robots = await request.get('/robots.txt');
  expect(await robots.text()).toContain('https://debates.geobrowser.io/sitemap.xml');
  const manifest = await request.get('/debates.webmanifest');
  expect(await manifest.json()).toMatchObject({ name: 'Geo Debates', start_url: '/explore' });
  expect((await request.get('/this-page-does-not-exist', { maxRedirects: 0 })).status()).toBe(404);
});

test('keeps calls and chat reachable within a topic space', async ({ page }, testInfo) => {
  const spacePath = '/space/4582fbbee28a16589154f7e36f1ee3c5';
  await page.goto(`${spacePath}/calls`);
  await expect(page.getByRole('group', { name: 'View', exact: true })).toBeVisible();
  await expect(page.getByText('Calls are not available yet.', { exact: true })).toHaveCount(0);
  await page.goto(`${spacePath}/chat`);
  await expect(page.getByText('Chat is not available yet.', { exact: true })).toHaveCount(0);
  if (testInfo.project.name === 'mobile') {
    await expect(page.getByRole('button', { name: 'Channels: # general', exact: true })).toBeVisible();
  } else {
    await expect(page.getByRole('navigation', { name: 'Channels', exact: true })).toBeVisible();
  }
  await expect(page).toHaveURL(`${testInfo.project.use.baseURL ?? 'http://127.0.0.1:4319'}${spacePath}/chat`);
});

test("opens the feed in the browser app's navigation", async ({ page }, testInfo) => {
  const mobile = testInfo.project.name === 'mobile';
  const browser = process.env.NEXT_PUBLIC_BROWSER_ORIGIN ?? 'https://browser.geobrowser.io';
  await page.goto('/');
  await expect(page).toHaveURL(/\/explore$/);
  await expect(page).toHaveTitle('Geo Debates');
  await expect(page.getByRole('main').first()).toBeVisible();
  await expect(page.getByRole('article').first()).toBeVisible();
  await expect(page.getByText('Something went wrong', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('debates-feed.png'), fullPage: false });

  const nav = page.getByRole('navigation', { name: mobile ? 'Tabs' : 'Primary', exact: true });
  for (const [name, path] of [
    ['Explore', '/explore'],
    ['Collections', '/me'],
    ['Bounties', '/requests'],
    ...(mobile ? [] : [['Curators', '/curators']]),
  ]) {
    await expect(nav.getByRole('link', { name, exact: true })).toHaveAttribute('href', `${browser}${path}`);
  }
  await expect(nav.getByRole('link', { name: 'Debates', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: /^Lobbies/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: mobile ? 'Log in' : 'Sign up or login' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open browse menu' })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await page.getByRole('button', { name: 'Find a debate' }).first().click();
  const hub = page.getByRole(mobile ? 'dialog' : 'complementary', { name: 'Debates', exact: true });
  await expect(hub).toBeVisible();
  await expect(hub.getByRole('heading', { name: 'Debates', exact: true })).toBeVisible();
});
