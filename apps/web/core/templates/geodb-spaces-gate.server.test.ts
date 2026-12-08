import { afterEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => ({ value: undefined as string | undefined }));

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (jar.value === undefined ? undefined : { value: jar.value }) }),
}));

const { isGeoDbSpacesEnabled } = await import('./geodb-spaces-gate.server');

afterEach(() => {
  jar.value = undefined;
  vi.unstubAllEnvs();
});

describe('isGeoDbSpacesEnabled', () => {
  it('is off on production with no cookie, and on with the tester cookie', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
    expect(await isGeoDbSpacesEnabled()).toBe(false);
    jar.value = '1';
    expect(await isGeoDbSpacesEnabled()).toBe(true);
  });

  it('is on in a preview with no cookie, and off with the cookie set to 0', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'preview');
    expect(await isGeoDbSpacesEnabled()).toBe(true);
    jar.value = '0';
    expect(await isGeoDbSpacesEnabled()).toBe(false);
  });
});
