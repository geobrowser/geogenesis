import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('~/core/environment/app-variant');
});

async function feedPropsFor(debatesApp: boolean) {
  vi.doMock('~/core/environment/app-variant', async importOriginal => ({
    ...(await importOriginal<object>()),
    IS_DEBATES_APP: debatesApp,
  }));
  const { EXPLORE_FEED_PROPS } = await import('./explore-page-feed');
  return EXPLORE_FEED_PROPS;
}

describe('EXPLORE_FEED_PROPS', () => {
  it('scrolls a card at a time in Genesis', async () => {
    expect((await feedPropsFor(false)).snapCards).toBe(true);
  });

  it('scrolls freely in the debates build', async () => {
    expect((await feedPropsFor(true)).snapCards).toBe(false);
  });
});
