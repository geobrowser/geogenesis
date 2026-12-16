import { describe, expect, it, vi } from 'vitest';

import { HANDOFF_SESSION_KEY, scrubBreadcrumb, scrubHandoffFragment, stashHandoffFragment } from './handoff-fragment';

const NONCE = 'q4Zr8uXk1Lw0aT3pVb6sYc9dHe2fGj5mNo7RtUvWx-_';
const EXT = 'abcdefghijklmnopabcdefghijklmnop';

function fakeWindow(href: string) {
  const url = new URL(href);
  const storage = new Map<string, string>();
  return {
    location: url as unknown as Location,
    history: {
      state: { kept: true },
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

describe('stashHandoffFragment', () => {
  it('on the window path, moves the fragment to sessionStorage and out of the address', () => {
    const win = fakeWindow(`https://www.geobrowser.io/lens/publish?a=1#n=${NONCE}&x=${EXT}`);
    stashHandoffFragment(win);
    expect(win.location.href).toBe('https://www.geobrowser.io/lens/publish?a=1');
    expect(win.history.replaceState).toHaveBeenCalledWith({ kept: true }, '', '/lens/publish?a=1');
    expect(JSON.parse(win.storage.get(HANDOFF_SESSION_KEY)!)).toEqual({ nonce: NONCE, extensionId: EXT });
  });

  it('leaves every other page alone', () => {
    const win = fakeWindow(`https://www.geobrowser.io/space/x#n=${NONCE}&x=${EXT}`);
    stashHandoffFragment(win);
    expect(win.history.replaceState).not.toHaveBeenCalled();
    expect(win.storage.size).toBe(0);
  });

  it('strips an invalid fragment and drops the handoff the tab held', () => {
    const win = fakeWindow('https://www.geobrowser.io/lens/publish#n=short&x=nope');
    win.storage.set(HANDOFF_SESSION_KEY, 'older');
    stashHandoffFragment(win);
    expect(win.location.hash).toBe('');
    expect(win.storage.size).toBe(0);
  });

  it('does nothing without a fragment, so a reload keeps the stored handoff', () => {
    const win = fakeWindow('https://www.geobrowser.io/lens/publish');
    win.storage.set(HANDOFF_SESSION_KEY, 'kept');
    stashHandoffFragment(win);
    expect(win.history.replaceState).not.toHaveBeenCalled();
    expect(win.storage.get(HANDOFF_SESSION_KEY)).toBe('kept');
  });
});

describe('scrubHandoffFragment', () => {
  it('drops a handoff fragment from absolute and relative addresses', () => {
    expect(scrubHandoffFragment(`https://www.geobrowser.io/lens/publish#n=${NONCE}&x=${EXT}`)).toBe(
      'https://www.geobrowser.io/lens/publish'
    );
    expect(scrubHandoffFragment(`/lens/publish#x=${EXT}&n=${NONCE}`)).toBe('/lens/publish');
  });

  it('keeps every other fragment', () => {
    expect(scrubHandoffFragment('/space/a#section')).toBe('/space/a#section');
    expect(scrubHandoffFragment('/space/a#an=1')).toBe('/space/a#an=1');
  });
});

describe('scrubBreadcrumb', () => {
  it('scrubs a navigation breadcrumb’s from and to', () => {
    const crumb = scrubBreadcrumb({
      category: 'navigation',
      data: { from: `/lens/publish#n=${NONCE}&x=${EXT}`, to: '/lens/publish' },
    });
    expect(crumb.data).toEqual({ from: '/lens/publish', to: '/lens/publish' });
  });

  it('scrubs a request breadcrumb’s url and the message', () => {
    const crumb = scrubBreadcrumb({
      category: 'fetch',
      message: `loaded /lens/publish#n=${NONCE}&x=${EXT}`,
      data: { url: `https://www.geobrowser.io/lens/publish#n=${NONCE}` },
    });
    expect(crumb.message).toBe('loaded /lens/publish');
    expect(crumb.data?.url).toBe('https://www.geobrowser.io/lens/publish');
  });

  it('returns other breadcrumbs unchanged', () => {
    const crumb = { category: 'ui.click', data: { from: '/a#b' } };
    expect(scrubBreadcrumb(crumb)).toEqual(crumb);
  });
});
