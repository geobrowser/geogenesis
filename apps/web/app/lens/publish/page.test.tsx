import { afterEach, describe, expect, it, vi } from 'vitest';

import LensPublishPage from './page';

const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  })
);
vi.mock('next/navigation', () => ({ notFound }));
vi.mock('~/partials/lens/publish-window', () => ({ PublishWindow: () => null }));

afterEach(() => vi.unstubAllEnvs());

describe('/lens/publish', () => {
  it('does not exist unless the env turns it on', () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED', '');
    expect(() => LensPublishPage()).toThrow('NEXT_NOT_FOUND');
    vi.stubEnv('NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED', '1');
    expect(() => LensPublishPage()).toThrow('NEXT_NOT_FOUND');
  });

  it('renders the window when it is on', () => {
    vi.stubEnv('NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED', 'true');
    expect(LensPublishPage()).toBeTruthy();
  });
});
