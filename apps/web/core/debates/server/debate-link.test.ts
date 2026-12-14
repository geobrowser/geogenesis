import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { HIDDEN_PROPERTY_ID } from '~/core/moderation/hidden';
import { createShareLink } from '~/core/sharing/share-link';

import { debateLinkPath } from './debate-link';

const ID = '01a13b2c93b4702384da0926a56c265a';
const DASHED = '01A13B2C-93B4-7023-84DA-0926A56C265A';
const SPACE = '4582fbbee28a16589154f7e36f1ee3c5';
const debate = { types: [{ id: DEBATE_TYPE_ID, name: 'Debate' }], values: [], spaces: [SPACE] };

const graph = vi.hoisted(() => ({ entity: null as unknown, calls: 0 }));
vi.mock('~/core/io/queries', async () => {
  const { Effect } = await import('effect');
  return {
    getEntityPage: () => {
      graph.calls += 1;
      return Effect.succeed(graph.entity ? { entity: graph.entity, relations: [] } : null);
    },
  };
});

const open = (query = '', id = ID, entity: unknown = debate) =>
  debateLinkPath(id, new URLSearchParams(query), { fetchEntity: async () => entity as never });

describe('old recording shares at /debate/<id>', () => {
  it.each([ID, DASHED])('opens Explore on the debate, campaign and share tags kept: %s', async id => {
    expect(await open('utm_source=x&utm_content=v1:debate&tag=a&tag=b', id)).toBe(
      `/explore?utm_source=x&utm_content=v1%3Adebate&tag=a&tag=b&entry=${ID}`
    );
    expect(await open('', id)).toBe(`/explore?entry=${ID}`);
  });

  it('opens the full view on the debate’s own page, at its moment', async () => {
    expect(await open('fullscreen=true')).toBe(`/space/${SPACE}/${ID}`);
    expect(await open('fullscreen=true&time=124.7&utm_source=x')).toBe(`/space/${SPACE}/${ID}?utm_source=x&t=124`);
    expect(await open('time=90', DASHED)).toBe(`/space/${SPACE}/${ID}?t=90`);
    expect(await open('fullscreen=true&time=abc')).toBe(`/space/${SPACE}/${ID}`);
    // `/live?debate=` arrives with the parameter still on it.
    expect(await open(`debate=${ID}&fullscreen=true&time=5`)).toBe(`/space/${SPACE}/${ID}?t=5`);
    expect(await open('fullscreen=true', ID, { ...debate, spaces: [] })).toBe(`/explore?entry=${ID}`);
  });

  it('opens plain Explore for an id that is not one', async () => {
    expect(await open('utm_source=x&fullscreen=true', 'not-an-id')).toBe('/explore?utm_source=x');
    expect(await open('', 'not-an-id')).toBe('/explore');
  });
});

describe('rooms at /debate/<id>', () => {
  it('opens the room for an id the graph has no visible debate for', async () => {
    expect(await open('', ID, null)).toBeNull();
    expect(await open('', ID, { ...debate, types: [] })).toBeNull();
    const hidden = { ...debate, values: [{ property: { id: HIDDEN_PROPERTY_ID }, value: 'true' }] };
    expect(await open('', ID, hidden)).toBeNull();
  });

  it('asks nothing for a lobby link', async () => {
    const fetchEntity = vi.fn();
    expect(await debateLinkPath(ID, new URLSearchParams('via=lobby'), { fetchEntity })).toBeNull();
    expect(fetchEntity).not.toHaveBeenCalled();
  });

  it('opens the room when the graph fails, or is slower than the limit', async () => {
    const failing = async () => Promise.reject(new Error('offline'));
    expect(await debateLinkPath(ID, new URLSearchParams(), { fetchEntity: failing })).toBeNull();
    const stalled = (_: string, signal: AbortSignal) =>
      new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    const started = Date.now();
    expect(await debateLinkPath(ID, new URLSearchParams(), { fetchEntity: stalled, timeoutMs: 30 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(500);
  });
});

describe('proxy.ts', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    graph.entity = null;
    graph.calls = 0;
  });

  async function request(path: string, variant = 'debates', headers: Record<string, string> = {}) {
    vi.stubEnv('NEXT_PUBLIC_APP_VARIANT', variant);
    vi.resetModules();
    const proxy = (await import('~/proxy')).default;
    return proxy(new NextRequest(new URL(path, 'https://debates.geobrowser.io'), { headers }));
  }
  const origin = 'https://debates.geobrowser.io';

  it('answers an old share with a real 307, to a person and to a preview crawler', async () => {
    graph.entity = debate;
    for (const headers of [{ 'sec-fetch-mode': 'navigate' }, {}] as Record<string, string>[]) {
      const response = await request(`/debate/${DASHED}?utm_source=x`, 'debates', headers);
      expect(response.status).toBe(307);
      expect(response.headers.get('location')).toBe(`${origin}/explore?utm_source=x&entry=${ID}`);
    }
  });

  it('lets a room through, and never delays the app’s own navigation to one', async () => {
    const response = await request(`/debate/${ID}`, 'debates', { 'sec-fetch-mode': 'navigate' });
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(graph.calls).toBe(1);
    await request(`/debate/${ID}`, 'debates', { 'sec-fetch-mode': 'cors' });
    expect(graph.calls).toBe(1);
  });

  it('changes nothing in Genesis', async () => {
    graph.entity = debate;
    const response = await request(`/debate/${ID}`, '');
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(graph.calls).toBe(0);
  });

  it('expands the short share code of a lobby or a debate page and stays on that path', async () => {
    for (const [path, kind] of [
      [`/debate/${ID}?via=lobby`, 'lobby'],
      [`/space/${SPACE}/${ID}`, 'debate'],
    ] as const) {
      const { url } = createShareLink(`${origin}${path}`, kind, ID, 'copy_link');
      expect(url).toContain('si=');
      const location = (await request(url)).headers.get('location')!;
      expect(new URL(location).pathname).toBe(path.split('?')[0]);
      expect(location).toContain('utm_campaign=geo_share');
      expect((await request(location)).headers.get('x-middleware-next')).toBe('1');
    }
  });
});
