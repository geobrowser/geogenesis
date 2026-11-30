// @vitest-environment node
import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { SerializedOp } from '~/core/chat/inject-types';

import { TEMPLATE_ONTOLOGY as T } from '../../ontology';
import {
  JOB_DEADLINE_MS,
  MIN_POLL_GAP_MS,
  SUBMIT_TIMEOUT_MS,
  advanceDraft,
  driveDraft,
  injectTypeForUrl,
} from './runner';
import { type StartInput, startDraft } from './start';
import { DRAFT_TTL_MS, createDraftStore, memoryBackend, redisBackend } from './store';

const inject = vi.hoisted(() => ({
  start: vi.fn(),
  fetch: vi.fn(),
  NotStarted: class extends Error {},
}));
vi.mock('~/core/chat/server/inject-client', () => ({
  startInjectJob: inject.start,
  fetchInjectJob: inject.fetch,
  InjectNotStartedError: inject.NotStarted,
}));

const CLAIM = 'c'.repeat(32);
const ops: SerializedOp[] = [
  {
    type: 'createEntity',
    id: CLAIM,
    values: [{ property: SystemIds.NAME_PROPERTY, value: { type: 'text', value: 'A' } }],
  },
  {
    type: 'createRelation',
    id: 'd'.repeat(32),
    from: CLAIM,
    to: T.CLAIM_TYPE_ID,
    relationType: SystemIds.TYPES_PROPERTY,
  },
];
const done = (found = ops) => ({ status: 'completed', name: 'x', ops: found });

const input: StartInput = {
  wallet: '0xa',
  pageId: '1'.repeat(32),
  pageSpaceId: '2'.repeat(32),
  sourceId: '3'.repeat(32),
  sourceName: 'Source',
  url: 'https://news.example/a',
};
const otherPage = { ...input, pageId: '9'.repeat(32) };
const spend = vi.fn();
const refund = vi.fn();
let store = createDraftStore(memoryBackend());
const start = (from = input) => startDraft(store, from, spend);
const only = async () => (await store.list(input.wallet, input.pageId))[0]!;
const advance = async () => advanceDraft(store, await only());
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  store = createDraftStore(memoryBackend());
  inject.start.mockReset().mockResolvedValue('job-1');
  inject.fetch.mockReset().mockResolvedValue({ status: 'pending' });
  refund.mockReset();
  spend.mockReset().mockResolvedValue({ ok: true, refund });
  return () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  };
});

describe('startDraft', () => {
  it('submits one job and keeps the draft working under its job id', async () => {
    expect(await start()).toMatchObject({ kind: 'started', draft: { status: 'working', jobId: 'job-1' } });
    expect(await only()).toMatchObject({ jobId: 'job-1' });
  });

  it('a second press returns the first draft, without a job or an allowance', async () => {
    await start();
    expect(await start()).toMatchObject({ kind: 'existing' });
    expect(inject.start).toHaveBeenCalledTimes(1);
    expect(spend).toHaveBeenCalledTimes(1);
  });

  it('presses at the same moment submit one job', async () => {
    const results = await Promise.all([start(), start(), start()]);
    expect(results.filter(result => result.kind === 'started')).toHaveLength(1);
    expect(inject.start).toHaveBeenCalledTimes(1);
  });

  it('refuses the same source on another page while it is active, for that wallet only', async () => {
    await start();
    expect(await start(otherPage)).toMatchObject({ kind: 'elsewhere' });
    expect(await start({ ...otherPage, wallet: '0xb' })).toMatchObject({ kind: 'started' });
  });

  it.each(['ready with nothing', 'failed', 'published', 'dismissed'])('lets the source go when %s', async how => {
    await start();
    wait(MIN_POLL_GAP_MS);
    inject.fetch.mockResolvedValue(how === 'failed' ? { status: 'failed' } : done(how.includes('nothing') ? [] : ops));
    const draft = (await advance())!;
    if (how === 'published') await store.update(draft.id, () => ({ status: 'published' }));
    if (how === 'dismissed') await store.update(draft.id, () => 'delete');
    expect(await start(otherPage)).toMatchObject({ kind: 'started' });
  });

  it('over the limit nothing is submitted, stored or held', async () => {
    spend.mockResolvedValueOnce({ ok: false, retryAfterSeconds: 9 });
    expect(await start()).toEqual({ kind: 'limited', retryAfterSeconds: 9 });
    expect(inject.start).not.toHaveBeenCalled();
    expect(await only()).toBeUndefined();
    expect(await start(otherPage)).toMatchObject({ kind: 'started' });
  });

  it('a limiter that throws holds nothing either', async () => {
    spend.mockRejectedValueOnce(new Error('redis down'));
    await expect(start()).rejects.toThrow('redis down');
    expect(await start(otherPage)).toMatchObject({ kind: 'started' });
  });

  it('a job that cannot be submitted is a failed draft, whose retry spends again', async () => {
    inject.start.mockRejectedValueOnce(new Error('down'));
    expect(await start()).toMatchObject({ kind: 'started', draft: { status: 'failed' } });
    expect(await start()).toMatchObject({ kind: 'started', draft: { status: 'working', attempt: 2 } });
    expect((await only()).error).toBeUndefined();
    expect(spend).toHaveBeenCalledTimes(2);
  });

  it('presses at the same moment spend once', async () => {
    await Promise.all([start(), start()]);
    expect(spend).toHaveBeenCalledTimes(1);
    expect(refund).not.toHaveBeenCalled();
  });

  it('a press that comes while the first is spending gets its draft', async () => {
    let second: Promise<unknown> | undefined;
    spend.mockImplementationOnce(async () => {
      second = start();
      await second;
      return { ok: true, refund };
    });
    expect(await start()).toMatchObject({ kind: 'started' });
    expect(await second).toMatchObject({ kind: 'existing' });
    expect(spend).toHaveBeenCalledTimes(1);
  });

  it('a retry over the limit leaves the draft failed as it was', async () => {
    inject.start.mockRejectedValueOnce(new Error('down'));
    await start();
    const { error } = await only();
    spend.mockResolvedValueOnce({ ok: false, retryAfterSeconds: 9 });
    expect(await start()).toMatchObject({ kind: 'limited' });
    expect(await only()).toMatchObject({ status: 'failed', error });
    expect(await store.listWorking(10)).toEqual([]);
    expect(await start(otherPage)).toMatchObject({ kind: 'started' });
  });

  it('refunds a submit that started no job, and no other failure', async () => {
    inject.start.mockRejectedValueOnce(new inject.NotStarted('503'));
    await start();
    expect(refund).toHaveBeenCalledTimes(1);
    inject.start.mockRejectedValueOnce(new Error('timed out'));
    await start();
    inject.start.mockResolvedValue('job-2');
    await start();
    wait(MIN_POLL_GAP_MS);
    inject.fetch.mockResolvedValue({ status: 'failed' });
    await advance();
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it('two retries at the same moment submit one job', async () => {
    inject.start.mockRejectedValueOnce(new Error('down'));
    await start();
    await Promise.all([start(), start()]);
    expect(inject.start).toHaveBeenCalledTimes(2);
  });
});

describe('advanceDraft', () => {
  beforeEach(async () => {
    await start();
    wait(MIN_POLL_GAP_MS);
  });

  it('a pending job stays working', async () => {
    expect(await advance()).toMatchObject({ status: 'working' });
  });

  it('a finished job is ready with its claims, for anyone who reads it later', async () => {
    inject.fetch.mockResolvedValue(done());
    expect(await advance()).toMatchObject({ status: 'ready', claims: [{ name: 'A' }] });
    expect(await only()).toMatchObject({ status: 'ready' });
  });

  it('a job that ran past its request is finished by the next read', async () => {
    wait(6 * 60_000);
    inject.fetch.mockResolvedValue(done());
    expect(await advance()).toMatchObject({ status: 'ready' });
  });

  it.each([{ status: 'failed', error: 'internal detail' }, { status: 'not_found' }])('%j fails it', async reply => {
    inject.fetch.mockResolvedValue(reply);
    const failed = await advance();
    expect(failed).toMatchObject({ status: 'failed' });
    expect(failed!.error).not.toContain('internal');
  });

  it('a result whose claims cannot be read fails it at once', async () => {
    inject.fetch.mockResolvedValue(done([null as never]));
    expect(await advance()).toMatchObject({ status: 'failed' });
  });

  it('a poll that throws leaves it working', async () => {
    inject.fetch.mockRejectedValue(new Error('timeout'));
    expect(await advance()).toMatchObject({ status: 'working' });
  });

  it('readers at the same moment poll once', async () => {
    const draft = await only();
    await Promise.all([1, 2, 3].map(() => advanceDraft(store, draft)));
    expect(inject.fetch).toHaveBeenCalledTimes(1);
  });

  it('past the deadline it polls a last time, and fails unless that is the result', async () => {
    wait(JOB_DEADLINE_MS);
    const draft = await only();
    expect(await advanceDraft(store, draft)).toMatchObject({ status: 'failed' });
    expect(inject.fetch).toHaveBeenCalledTimes(1);
  });

  it('a result that arrives past the deadline is kept', async () => {
    wait(JOB_DEADLINE_MS);
    inject.fetch.mockResolvedValue(done());
    expect(await advance()).toMatchObject({ status: 'ready' });
  });

  it("a runner left from an earlier attempt can't settle the retry", async () => {
    const stale = await only();
    let answer = (_: unknown) => {};
    inject.fetch.mockReturnValueOnce(new Promise(resolve => (answer = resolve)));
    const polling = advanceDraft(store, stale);
    await vi.waitFor(() => expect(inject.fetch).toHaveBeenCalled());
    await store.update(stale.id, () => ({ status: 'failed' }));
    inject.start.mockResolvedValue('job-2');
    await start();
    answer(done());
    await polling;
    expect(await only()).toMatchObject({ status: 'working', jobId: 'job-2', attempt: 2 });
  });

  it('a submit that died before its job id fails, and is not submitted again', async () => {
    await store.update((await only()).id, () => ({ jobId: null }));
    expect(await advance()).toMatchObject({ status: 'working' });
    wait(SUBMIT_TIMEOUT_MS);
    expect(await advance()).toMatchObject({ status: 'failed' });
    expect(inject.start).toHaveBeenCalledTimes(1);
  });
});

describe('driveDraft', () => {
  const sleep = async (ms: number) => void wait(ms);

  it('polls until the job settles, and stops', async () => {
    await start();
    inject.fetch.mockResolvedValueOnce({ status: 'pending' }).mockResolvedValueOnce(done());
    await driveDraft(store, (await only()).id, { sleep });
    expect(await only()).toMatchObject({ status: 'ready' });
    expect(inject.fetch).toHaveBeenCalledTimes(2);
  });

  it('stops inside its budget and leaves the draft working for the sweep', async () => {
    await start();
    await driveDraft(store, (await only()).id, { sleep, budgetMs: 30_000 });
    expect(await store.listWorking(10)).toHaveLength(1);
    expect(inject.fetch.mock.calls.length).toBeLessThanOrEqual(5);
  });
});

describe('listWorking', () => {
  it('has only working drafts', async () => {
    await start();
    expect(await store.listWorking(10)).toHaveLength(1);
    await store.update((await only()).id, () => ({ status: 'ready' }));
    expect(await store.listWorking(10)).toEqual([]);
  });
});

describe('list', () => {
  it('is the newest 200, newest first', async () => {
    for (let i = 0; i < 201; i++) {
      wait(1);
      await start({ ...input, url: `https://news.example/${i}` });
    }
    const drafts = await store.list(input.wallet, input.pageId);
    expect(drafts).toHaveLength(200);
    expect([drafts[0]!.url, drafts[199]!.url]).toEqual(['https://news.example/200', 'https://news.example/1']);
  });
});

describe('redisBackend', () => {
  const redis = { get: vi.fn(), eval: vi.fn(), zadd: vi.fn(), zrem: vi.fn(), zrange: vi.fn(), pexpire: vi.fn() };
  const backend = redisBackend(redis as never);
  beforeEach(() => Object.values(redis).forEach(fn => fn.mockReset()));

  it('compares and sets in one script, with the week-long expiry', async () => {
    redis.eval.mockResolvedValue(1);
    expect(await backend.compareAndSet('k', null, 'v', DRAFT_TTL_MS)).toBe(true);
    expect(redis.eval.mock.calls[0]!.slice(1)).toEqual([['k'], ['0', '', '1', 'v', '604800000']]);
    redis.eval.mockResolvedValue(0);
    expect(await backend.compareAndSet('k', 'old', null, DRAFT_TTL_MS)).toBe(false);
    expect(redis.eval.mock.calls[1]!.slice(1)).toEqual([['k'], ['1', 'old', '0', '', '604800000']]);
  });

  it('reads a set from either end', async () => {
    await backend.members('s', 5);
    await backend.members('s', 5, true);
    expect(redis.zrange.mock.calls).toEqual([
      ['s', 0, 4, { rev: false }],
      ['s', 0, 4, { rev: true }],
    ]);
  });

  it('a set expires with its newest member', async () => {
    await backend.addMember('s', 'm', 5, DRAFT_TTL_MS);
    expect(redis.zadd).toHaveBeenCalledWith('s', { score: 5, member: 'm' });
    expect(redis.pexpire).toHaveBeenCalledWith('s', DRAFT_TTL_MS);
  });

  it('a write that loses to another is retried on what that one wrote', async () => {
    const memory = memoryBackend();
    let interrupted = false;
    const racing = createDraftStore({
      ...memory,
      compareAndSet: async (key, expected, next, ttl) => {
        if (!interrupted && expected && key.includes(':draft:')) {
          interrupted = true;
          await memory.compareAndSet(key, expected, expected.replace('"Source"', '"Renamed"'), ttl);
          return false;
        }
        return memory.compareAndSet(key, expected, next, ttl);
      },
    });
    await startDraft(racing, input, spend);
    expect((await racing.list(input.wallet, input.pageId))[0]).toMatchObject({ sourceName: 'Renamed', jobId: 'job-1' });
  });
});

it.each([
  ['https://x.com/a/status/1', 'tweet'],
  ['https://old.reddit.com/r/a', 'post'],
  ['https://me.substack.com/p/a', 'post'],
  ['https://en.wikipedia.org/wiki/A', 'post'],
  ['https://www.reuters.com/a', 'news-story-single'],
])('%s is imported as %s', (url, type) => expect(injectTypeForUrl(url)).toBe(type));
