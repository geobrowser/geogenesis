import { Redis } from '@upstash/redis';

import { createHash } from 'node:crypto';

import { type ClaimDraft, isActive } from '../types';

/** Drafts are kept a week from their last change. */
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60_000;

const PREFIX = 'claim-drafts';
const MAX_WRITE_TRIES = 8;

/**
 * The few operations drafts need, so Redis and the local-dev fallback share all the logic. Values are
 * strings. `compareAndSet` writes only while the key still holds `expected` (null: no key); a null
 * `next` deletes.
 */
export type DraftBackend = {
  get(key: string): Promise<string | null>;
  compareAndSet(key: string, expected: string | null, next: string | null, ttlMs: number): Promise<boolean>;
  addMember(key: string, member: string, score: number, ttlMs: number): Promise<void>;
  removeMember(key: string, member: string): Promise<void>;
  /** Lowest score first. */
  members(key: string, limit: number): Promise<string[]>;
};

const COMPARE_AND_SET = `
local current = redis.call('GET', KEYS[1])
if ARGV[1] == '0' then
  if current then return 0 end
elseif current ~= ARGV[2] then
  return 0
end
if ARGV[3] == '0' then
  redis.call('DEL', KEYS[1])
else
  redis.call('SET', KEYS[1], ARGV[4], 'PX', ARGV[5])
end
return 1
`;

export function redisBackend(
  redis: Pick<Redis, 'get' | 'eval' | 'zadd' | 'zrem' | 'zrange' | 'pexpire'>
): DraftBackend {
  return {
    get: key => redis.get<string>(key),
    compareAndSet: async (key, expected, next, ttlMs) =>
      Number(
        await redis.eval(
          COMPARE_AND_SET,
          [key],
          [expected === null ? '0' : '1', expected ?? '', next === null ? '0' : '1', next ?? '', String(ttlMs)]
        )
      ) === 1,
    addMember: async (key, member, score, ttlMs) => {
      await redis.zadd(key, { score, member });
      await redis.pexpire(key, ttlMs);
    },
    removeMember: async (key, member) => {
      await redis.zrem(key, member);
    },
    members: (key, limit) => redis.zrange<string[]>(key, 0, limit - 1),
  };
}

export function memoryBackend(): DraftBackend {
  const values = new Map<string, string>();
  const sets = new Map<string, Map<string, number>>();
  return {
    get: async key => values.get(key) ?? null,
    compareAndSet: async (key, expected, next) => {
      if ((values.get(key) ?? null) !== expected) return false;
      if (next === null) values.delete(key);
      else values.set(key, next);
      return true;
    },
    addMember: async (key, member, score) => {
      sets.set(key, (sets.get(key) ?? new Map()).set(member, score));
    },
    removeMember: async (key, member) => {
      sets.get(key)?.delete(member);
    },
    members: async (key, limit) =>
      [...(sets.get(key) ?? [])]
        .sort((a, b) => a[1] - b[1])
        .slice(0, limit)
        .map(([member]) => member),
  };
}

export class DraftStoreUnavailableError extends Error {
  constructor() {
    super('Claim drafts need Upstash Redis');
    this.name = 'DraftStoreUnavailableError';
  }
}

const hash = (...parts: string[]) => createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32);

export const draftId = (wallet: string, pageId: string, url: string) => hash(wallet, pageId, url);

export function createDraftStore(backend: DraftBackend) {
  const draftKey = (id: string) => `${PREFIX}:draft:${id}`;
  const pageKey = (wallet: string, pageId: string) => `${PREFIX}:page:${wallet}:${pageId}`;
  const activeKey = (wallet: string, url: string) => `${PREFIX}:active:${wallet}:${hash(url)}`;
  const workingKey = `${PREFIX}:working`;

  const read = async (id: string) => {
    const raw = await backend.get(draftKey(id));
    return { raw, draft: raw === null ? null : (JSON.parse(raw) as ClaimDraft) };
  };

  const release = async ({ wallet, url, id }: ClaimDraft) => {
    await backend.compareAndSet(activeKey(wallet, url), id, null, DRAFT_TTL_MS);
  };

  /** The sets and the hold on the source, as a draft's new status needs them. */
  const index = async (draft: ClaimDraft) => {
    await backend.addMember(pageKey(draft.wallet, draft.pageId), draft.id, draft.startedAt, DRAFT_TTL_MS);
    if (draft.status === 'working') await backend.addMember(workingKey, draft.id, draft.startedAt, DRAFT_TTL_MS);
    else await backend.removeMember(workingKey, draft.id);
    if (!isActive(draft)) await release(draft);
  };

  const get = async (id: string) => (await read(id)).draft;

  /**
   * Read-modify-write, retried when another instance wrote in between. `change` returns the next
   * draft, `null` to leave it, or 'delete'. Resolves to whether this call wrote.
   */
  const update = async (
    id: string,
    change: (draft: ClaimDraft) => Partial<ClaimDraft> | 'delete' | null
  ): Promise<{ draft: ClaimDraft | null; changed: boolean }> => {
    for (let i = 0; i < MAX_WRITE_TRIES; i++) {
      const { raw, draft } = await read(id);
      if (!draft) return { draft: null, changed: false };
      const changes = change(draft);
      if (changes === null) return { draft, changed: false };
      if (changes === 'delete') {
        if (!(await backend.compareAndSet(draftKey(id), raw, null, DRAFT_TTL_MS))) continue;
        await backend.removeMember(pageKey(draft.wallet, draft.pageId), id);
        await backend.removeMember(workingKey, id);
        await release(draft);
        return { draft: null, changed: true };
      }
      const next: ClaimDraft = { ...draft, ...changes, revision: draft.revision + 1 };
      if (!(await backend.compareAndSet(draftKey(id), raw, JSON.stringify(next), DRAFT_TTL_MS))) continue;
      await index(next);
      return { draft: next, changed: true };
    }
    throw new Error('claim draft is being written too often');
  };

  return {
    get,
    update,

    /** Newest first. */
    async list(wallet: string, pageId: string): Promise<ClaimDraft[]> {
      const ids = await backend.members(pageKey(wallet, pageId), 200);
      const drafts = await Promise.all(ids.map(get));
      return drafts.filter((draft): draft is ClaimDraft => draft?.wallet === wallet).reverse();
    },

    /** Working drafts, the one started longest ago first. Ones that expired are dropped from the set. */
    async listWorking(limit: number): Promise<ClaimDraft[]> {
      const ids = await backend.members(workingKey, limit);
      const drafts = await Promise.all(
        ids.map(async id => {
          const draft = await get(id);
          if (draft?.status !== 'working') await backend.removeMember(workingKey, id);
          return draft;
        })
      );
      return drafts.filter((draft): draft is ClaimDraft => draft?.status === 'working');
    },

    /** Takes the wallet's hold on a source. Resolves to the active draft already holding it, or null. */
    async hold({ wallet, url, id }: { wallet: string; url: string; id: string }): Promise<ClaimDraft | null> {
      const key = activeKey(wallet, url);
      for (let i = 0; i < MAX_WRITE_TRIES; i++) {
        const holder = await backend.get(key);
        if (holder !== null && holder !== id) {
          const draft = await get(holder);
          if (draft && isActive(draft)) return draft;
        }
        if (holder === id || (await backend.compareAndSet(key, holder, id, DRAFT_TTL_MS))) return null;
      }
      throw new Error('claim draft hold is being written too often');
    },

    /** Gives the hold back when the start didn't go through, unless another press of it did. */
    async unhold({ wallet, url, id }: { wallet: string; url: string; id: string }): Promise<void> {
      const draft = await get(id);
      if (draft && isActive(draft)) return;
      await backend.compareAndSet(activeKey(wallet, url), id, null, DRAFT_TTL_MS);
    },

    /** Writes a new draft. False when one with its id already exists. */
    async create(draft: ClaimDraft): Promise<boolean> {
      if (!(await backend.compareAndSet(draftKey(draft.id), null, JSON.stringify(draft), DRAFT_TTL_MS))) return false;
      await index(draft);
      return true;
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;

const shared = globalThis as typeof globalThis & { __claimDraftStore?: DraftStore };

/**
 * Upstash, under either env pair. Local dev without it keeps drafts in this process: they are lost on
 * restart. A production deploy without it has no drafts.
 */
export function claimDraftStore(): DraftStore {
  // On globalThis: in dev each route bundle has its own copy of this module.
  if (shared.__claimDraftStore) return shared.__claimDraftStore;
  const configured =
    (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL) &&
    (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN);
  if (configured) {
    // `fromEnv`, as the rate limiters read it. Compare-and-set compares exact strings, so the client
    // must not parse them.
    const redis = Redis.fromEnv({ automaticDeserialization: false, retry: { retries: 1 } });
    return (shared.__claimDraftStore = createDraftStore(redisBackend(redis)));
  }
  if (process.env.NODE_ENV === 'production') throw new DraftStoreUnavailableError();
  console.warn('[claim-drafts] No Upstash Redis: drafts are IN MEMORY, unlimited, and lost when this server restarts.');
  return (shared.__claimDraftStore = createDraftStore(memoryBackend()));
}
