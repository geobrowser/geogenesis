import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Space } from '~/core/io/dto/spaces';

const mocks = vi.hoisted(() => ({ space: null as Space | null, fetched: [] as string[] }));

vi.mock('~/partials/space-page/space-editors', () => ({ SpaceEditors: () => null }));
vi.mock('~/partials/space-page/space-members', () => ({ SpaceMembers: () => null }));
vi.mock('~/app/space/[id]/cached-fetch-space', () => ({
  cachedFetchSpace: async (id: string) => {
    mocks.fetched.push(id);
    return mocks.space;
  },
}));

const { SpaceSocialHeader } = await import('./space-social-header');

const TRAVEL_APP = '50c40aa5b7284f6ebcc3c643deaa30f2';
const TRAVEL_GAIA = 'ee46a2be23c092579cbd41365b54a9e0';

beforeEach(() => {
  mocks.space = null;
  mocks.fetched = [];
});

describe('SpaceSocialHeader', () => {
  // GeoDB ids are not Gaia spaces: no fake chips, no on-chain Join, no fetch.
  it('renders nothing for an unlinked app', async () => {
    expect(await SpaceSocialHeader({ spaceId: '11111111111111111111111111111111' })).toBeNull();
    expect(mocks.fetched).toEqual([]);
  });

  it('reads the linked Gaia space, not the app id', async () => {
    mocks.space = { id: TRAVEL_GAIA, type: 'DAO' } as Space;
    expect(await SpaceSocialHeader({ spaceId: TRAVEL_APP })).not.toBeNull();
    expect(mocks.fetched).toEqual([TRAVEL_GAIA]);
  });

  it('renders nothing when the linked space is missing from Gaia', async () => {
    expect(await SpaceSocialHeader({ spaceId: TRAVEL_APP })).toBeNull();
  });

  it('renders nothing for a personal space', async () => {
    mocks.space = { id: TRAVEL_GAIA, type: 'PERSONAL' } as Space;
    expect(await SpaceSocialHeader({ spaceId: TRAVEL_APP })).toBeNull();
  });
});
