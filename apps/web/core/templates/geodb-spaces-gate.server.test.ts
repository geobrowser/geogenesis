import { afterEach, describe, expect, it, vi } from 'vitest';

const jar = vi.hoisted(() => ({ value: undefined as string | undefined, reads: 0 }));

vi.mock('next/headers', () => ({
  cookies: async () => {
    jar.reads++;
    return { get: () => (jar.value === undefined ? undefined : { value: jar.value }) };
  },
}));

const {
  isGatedCustomGeoDbEntitySpace,
  isGatedCustomGeoDbSpace,
  isGeoDbSpacesEnabled,
  resolveGatedSpaceEntityTemplate,
  resolveGatedSpaceTemplate,
} = await import('./geodb-spaces-gate.server');
const { TRAVEL_SPACE_ID } = await import('./space-ids');

const PARIS = '61559f89ee4447c3ad1dda9799fb57e1';
const OTHER = '11111111111111111111111111111111';

afterEach(() => {
  jar.value = undefined;
  jar.reads = 0;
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

  it('routes Travel ids to the templates only while the gate is on', async () => {
    vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
    expect(await resolveGatedSpaceTemplate(TRAVEL_SPACE_ID)).toBeNull();
    expect(await resolveGatedSpaceEntityTemplate(PARIS)).toBeNull();
    expect(await isGatedCustomGeoDbSpace(TRAVEL_SPACE_ID)).toBe(false);
    expect(await isGatedCustomGeoDbEntitySpace(PARIS)).toBe(false);

    jar.value = '1';
    expect((await resolveGatedSpaceTemplate(TRAVEL_SPACE_ID))?.slug).toBe('travel');
    expect((await resolveGatedSpaceEntityTemplate(PARIS))?.slug).toBe('travel');
    expect(await isGatedCustomGeoDbSpace(TRAVEL_SPACE_ID)).toBe(true);
    expect(await isGatedCustomGeoDbEntitySpace(PARIS)).toBe(true);
  });

  it('never reads the cookie for a space that is not a GeoDB space', async () => {
    expect(await resolveGatedSpaceTemplate(OTHER)).toBeNull();
    expect(await resolveGatedSpaceEntityTemplate(OTHER)).toBeNull();
    expect(await isGatedCustomGeoDbSpace(OTHER)).toBe(false);
    expect(await isGatedCustomGeoDbEntitySpace(OTHER)).toBe(false);
    expect(jar.reads).toBe(0);
  });
});
