import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ExtensionUnreachableError,
  type LensChannel,
  allowedExtensionIds,
  bindAccount,
  chromeChannel,
  forgetHandoff,
  markAttempted,
  report,
  reportPublished,
  requestDraft,
  takeHandoff,
  wasAttempted,
} from './handoff';
import { parseHandoffFragment } from './handoff-fragment';
import { testDraft, testWire } from './test-draft';

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const OTHER = 'ponmlkjihgfedcbaponmlkjihgfedcba';
const NONCE = 'q4Zr8uXk1Lw0aT3pVb6sYc9dHe2fGj5mNo7RtUvWx-_';

/** A stand-in window: a URL, its history and this tab's sessionStorage. */
function fakeWindow(href: string, stored: Record<string, string> = {}) {
  const url = new URL(href);
  const storage = new Map(Object.entries(stored));
  return {
    location: url as unknown as Location,
    history: {
      state: null,
      replaceState: vi.fn((_state: unknown, _title: string, next: string) => {
        url.href = new URL(next, url).href;
      }),
    } as unknown as History,
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
      removeItem: (key: string) => void storage.delete(key),
    } as unknown as Storage,
    storage,
  };
}

describe('allowedExtensionIds', () => {
  it('reads the comma list and drops anything that is not an extension id', () => {
    expect(allowedExtensionIds(` ${EXT}, ${OTHER} ,nope,`)).toEqual([EXT, OTHER]);
    expect(allowedExtensionIds(undefined)).toEqual([]);
  });
});

describe('parseHandoffFragment', () => {
  it('reads the nonce and extension id', () => {
    expect(parseHandoffFragment(`#n=${NONCE}&x=${EXT}`)).toEqual({ nonce: NONCE, extensionId: EXT });
  });

  it.each([
    ['no nonce', `#x=${EXT}`],
    ['a short nonce', `#n=abc&x=${EXT}`],
    ['a nonce with other characters', `#n=${NONCE.slice(0, 30)}%3Cscript&x=${EXT}`],
    ['a bad extension id', `#n=${NONCE}&x=ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP`],
  ])('refuses %s', (_, hash) => {
    expect(parseHandoffFragment(hash)).toBeNull();
  });
});

describe('takeHandoff', () => {
  afterEach(() => vi.restoreAllMocks());

  it('takes the handoff and removes the fragment from the address', () => {
    const win = fakeWindow(`https://www.geobrowser.io/lens/publish?a=1#n=${NONCE}&x=${EXT}`);
    expect(takeHandoff(win, [EXT])).toEqual({ kind: 'ok', handoff: { nonce: NONCE, extensionId: EXT } });
    expect(win.location.href).toBe('https://www.geobrowser.io/lens/publish?a=1');
    expect(JSON.parse(win.storage.get('geo-lens-handoff')!)).toEqual({ nonce: NONCE, extensionId: EXT });
  });

  it('picks the handoff up again in the same tab after a redirect drops the fragment', () => {
    const first = fakeWindow(`https://www.geobrowser.io/lens/publish#n=${NONCE}&x=${EXT}`);
    takeHandoff(first, [EXT]);
    const back = fakeWindow('https://www.geobrowser.io/lens/publish', Object.fromEntries(first.storage));
    expect(takeHandoff(back, [EXT])).toEqual({ kind: 'ok', handoff: { nonce: NONCE, extensionId: EXT } });
  });

  it('is invalid with nothing in the address or the tab', () => {
    expect(takeHandoff(fakeWindow('https://www.geobrowser.io/lens/publish'), [EXT])).toEqual({
      kind: 'invalid',
      reason: 'missing',
    });
  });

  it('refuses an extension that is not on the list, and still strips the fragment', () => {
    const win = fakeWindow(`https://www.geobrowser.io/lens/publish#n=${NONCE}&x=${OTHER}`);
    expect(takeHandoff(win, [EXT])).toEqual({ kind: 'invalid', reason: 'unknown-extension' });
    expect(win.location.hash).toBe('');
  });

  it('ignores a stored handoff that is not valid', () => {
    const win = fakeWindow('https://www.geobrowser.io/lens/publish', {
      'geo-lens-handoff': JSON.stringify({ nonce: 'x', extensionId: EXT }),
    });
    expect(takeHandoff(win, [EXT])).toEqual({ kind: 'invalid', reason: 'missing' });
  });

  it('forgets the handoff and its attempt', () => {
    const win = fakeWindow(`https://www.geobrowser.io/lens/publish#n=${NONCE}&x=${EXT}`);
    takeHandoff(win, [EXT]);
    markAttempted(win, NONCE);
    forgetHandoff(win);
    expect(win.storage.size).toBe(0);
    expect(wasAttempted(win, NONCE)).toBe(false);
  });

  it('remembers an attempt for its nonce only, across a reload', () => {
    const win = fakeWindow(`https://www.geobrowser.io/lens/publish#n=${NONCE}&x=${EXT}`);
    takeHandoff(win, [EXT]);
    expect(wasAttempted(win, NONCE)).toBe(false);
    markAttempted(win, NONCE);
    const reloaded = fakeWindow('https://www.geobrowser.io/lens/publish', Object.fromEntries(win.storage));
    expect(takeHandoff(reloaded, [EXT])).toMatchObject({ kind: 'ok' });
    expect(wasAttempted(reloaded, NONCE)).toBe(true);
    expect(wasAttempted(reloaded, 'another-nonce')).toBe(false);
  });
});

describe('requestDraft', () => {
  const channel = (reply: unknown): LensChannel => vi.fn(async () => reply);

  it('sends hello with the nonce and returns the parsed draft', async () => {
    const send = channel({ type: 'draft', v: 1, draft: testWire() });
    expect(await requestDraft(send, NONCE)).toEqual({ kind: 'draft', draft: testDraft() });
    expect(send).toHaveBeenCalledWith({ type: 'hello', v: 1, nonce: NONCE });
  });

  it('passes on a refusal', async () => {
    expect(await requestDraft(channel({ type: 'error', v: 1, code: 'expired' }), NONCE)).toEqual({
      kind: 'refused',
      code: 'expired',
    });
  });

  it('calls anything else malformed', async () => {
    for (const reply of [
      undefined,
      'draft',
      { type: 'draft', v: 2, draft: testDraft() },
      { type: 'draft', v: 1, draft: {} },
    ])
      expect(await requestDraft(channel(reply), NONCE)).toEqual({ kind: 'malformed' });
  });
});

describe('chromeChannel', () => {
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { chrome?: unknown }).chrome;
  });

  const installRuntime = (sendMessage: (...args: unknown[]) => void, lastError?: { message: string }) => {
    (globalThis as { chrome?: unknown }).chrome = { runtime: { sendMessage, lastError } };
  };

  it('sends to the named extension and resolves with its reply', async () => {
    const sendMessage = vi.fn((_id: unknown, _message: unknown, callback: (reply: unknown) => void) => callback('ok'));
    installRuntime(sendMessage as never);
    await expect(chromeChannel(EXT)({ type: 'hello', v: 1, nonce: NONCE })).resolves.toBe('ok');
    expect(sendMessage.mock.calls[0]![0]).toBe(EXT);
  });

  it('rejects without extension messaging', async () => {
    await expect(chromeChannel(EXT)({ type: 'hello', v: 1, nonce: NONCE })).rejects.toBeInstanceOf(
      ExtensionUnreachableError
    );
  });

  it('rejects when Chrome reports no receiver', async () => {
    installRuntime(((_id: unknown, _m: unknown, callback: (reply: unknown) => void) => callback(undefined)) as never, {
      message: 'Could not establish connection.',
    });
    await expect(chromeChannel(EXT)({ type: 'hello', v: 1, nonce: NONCE })).rejects.toBeInstanceOf(
      ExtensionUnreachableError
    );
  });

  it('times out when the extension never answers', async () => {
    vi.useFakeTimers();
    installRuntime(() => undefined);
    const sent = chromeChannel(EXT, 1_000)({ type: 'hello', v: 1, nonce: NONCE });
    vi.advanceTimersByTime(1_000);
    await expect(sent).rejects.toBeInstanceOf(ExtensionUnreachableError);
  });
});

describe('report', () => {
  const failed = { type: 'failed', v: 1, nonce: NONCE, reason: 'Error' } as const;

  it('is true when the extension takes the report, and false when it refuses it', async () => {
    expect(await report(async () => ({ type: 'ok', v: 1 }), failed)).toBe(true);
    expect(await report(async () => ({ type: 'error', v: 1, code: 'expired' }), failed)).toBe(false);
  });

  it('never throws', async () => {
    const failing: LensChannel = async () => {
      throw new Error('gone');
    };
    expect(await report(failing, { type: 'cancelled', v: 1, nonce: NONCE, attempted: false })).toBe(false);
  });
});

describe('reportPublished', () => {
  const message = { type: 'published', v: 1, nonce: NONCE, id: 'a'.repeat(32), spaceId: 'b'.repeat(32) } as const;

  it('tries again until the extension takes it', async () => {
    let calls = 0;
    const flaky: LensChannel = async () => {
      calls += 1;
      if (calls < 3) throw new ExtensionUnreachableError('busy');
      return { ok: true };
    };
    expect(await reportPublished(flaky, message, { attempts: 3, delayMs: 0 })).toBe(true);
    expect(calls).toBe(3);
  });

  it('stops at a refusal: sending it again would be refused again', async () => {
    const refusing = vi.fn(async () => ({ type: 'error', v: 1, code: 'unknown' }));
    expect(await reportPublished(refusing, message, { attempts: 3, delayMs: 0 })).toBe(false);
    expect(refusing).toHaveBeenCalledTimes(1);
  });

  it('gives up after the last attempt without throwing', async () => {
    const down = vi.fn(async () => {
      throw new ExtensionUnreachableError('gone');
    });
    expect(await reportPublished(down, message, { attempts: 3, delayMs: 0 })).toBe(false);
    expect(down).toHaveBeenCalledTimes(3);
  });
});

describe('bindAccount', () => {
  const SPACE = '6'.repeat(32);

  it('sends the space and allows a write only on bound', async () => {
    const send = vi.fn(async () => ({ type: 'bound', v: 1 }));
    expect(await bindAccount(send, NONCE, SPACE)).toBe('bound');
    expect(send).toHaveBeenCalledWith({ type: 'account', v: 1, nonce: NONCE, spaceId: SPACE });
  });

  it.each([
    [{ type: 'error', v: 1, code: 'wrong-account' }, 'wrong-account'],
    [{ type: 'error', v: 1, code: 'expired' }, 'refused'],
    [{ type: 'ok', v: 1 }, 'refused'],
    [{ type: 'bound', v: 2 }, 'refused'],
    [null, 'refused'],
  ])('reads %j as %s', async (reply, binding) => {
    expect(await bindAccount(async () => reply, NONCE, SPACE)).toBe(binding);
  });

  it('is unreachable when the extension is', async () => {
    const down: LensChannel = async () => {
      throw new ExtensionUnreachableError('gone');
    };
    expect(await bindAccount(down, NONCE, SPACE)).toBe('unreachable');
  });
});
