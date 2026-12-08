import { describe, expect, it, vi } from 'vitest';

import type { Space } from '~/core/io/dto/spaces';

vi.mock('~/partials/space-page/space-editors', () => ({ SpaceEditors: () => null }));
vi.mock('~/partials/space-page/space-members', () => ({ SpaceMembers: () => null }));

const { SpaceSocialHeader } = await import('./space-social-header');

const SPACE = '50c40aa5b7284f6ebcc3c643deaa30f2';

describe('SpaceSocialHeader', () => {
  // GeoDB-only spaces have no Gaia counterpart: no fake chips, no on-chain Join.
  it('renders nothing when the space is not in Gaia', async () => {
    expect(await SpaceSocialHeader({ spaceId: SPACE, space: Promise.resolve(null) })).toBeNull();
  });

  it('renders nothing for a personal space', async () => {
    const space = Promise.resolve({ type: 'PERSONAL' } as Space);
    expect(await SpaceSocialHeader({ spaceId: SPACE, space })).toBeNull();
  });

  it('renders the live editors and members for a DAO space', async () => {
    const space = Promise.resolve({ type: 'DAO' } as Space);
    expect(await SpaceSocialHeader({ spaceId: SPACE, space })).not.toBeNull();
  });
});
