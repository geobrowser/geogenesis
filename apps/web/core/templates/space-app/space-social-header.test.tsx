import { describe, expect, it, vi } from 'vitest';

import type { Space } from '~/core/io/dto/spaces';

vi.mock('~/partials/space-page/space-editors', () => ({ SpaceEditors: () => null }));
vi.mock('~/partials/space-page/space-members', () => ({ SpaceMembers: () => null }));

const { SpaceSocialHeader } = await import('./space-social-header');

const SPACE = 'ee46a2be23c092579cbd41365b54a9e0';

describe('SpaceSocialHeader', () => {
  // An unlinked app, or a linked id Gaia no longer has: no fake chips, no on-chain Join.
  it('renders nothing without a Gaia space', async () => {
    expect(await SpaceSocialHeader({ space: Promise.resolve(null) })).toBeNull();
  });

  it('renders nothing for a personal space', async () => {
    const space = Promise.resolve({ id: SPACE, type: 'PERSONAL' } as Space);
    expect(await SpaceSocialHeader({ space })).toBeNull();
  });

  it('renders the live editors and members for a DAO space', async () => {
    const space = Promise.resolve({ id: SPACE, type: 'DAO' } as Space);
    expect(await SpaceSocialHeader({ space })).not.toBeNull();
  });
});
