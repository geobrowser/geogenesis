import { describe, expect, it, vi } from 'vitest';

import { checkClaim } from './claim-check';
import { CLAIM } from './test-draft';

const graph = (entity: { name: string | null; spaceIds: string[] } | null) => vi.fn(async () => entity);

describe('checkClaim', () => {
  it('passes a claim the graph has, in that space, under that name, and returns the graph’s copy', async () => {
    const read = graph({ name: CLAIM.name, spaceIds: ['1'.repeat(32), CLAIM.spaceId] });
    expect(await checkClaim(CLAIM, read)).toEqual({ kind: 'ok', claim: CLAIM });
    expect(read).toHaveBeenCalledWith(CLAIM.entityId);
  });

  it('matches ids written with or without dashes', async () => {
    const dashed = `${CLAIM.spaceId.slice(0, 8)}-${CLAIM.spaceId.slice(8, 12)}-${CLAIM.spaceId.slice(12, 16)}-${CLAIM.spaceId.slice(16, 20)}-${CLAIM.spaceId.slice(20)}`;
    expect(await checkClaim(CLAIM, graph({ name: CLAIM.name, spaceIds: [dashed] }))).toMatchObject({ kind: 'ok' });
  });

  it('refuses a claim the graph doesn’t have', async () => {
    expect(await checkClaim(CLAIM, graph(null))).toEqual({ kind: 'missing' });
  });

  it('shows the graph’s name for a claim renamed since the extension saw it', async () => {
    expect(await checkClaim(CLAIM, graph({ name: 'Wages rose 10% in 2024', spaceIds: [CLAIM.spaceId] }))).toEqual({
      kind: 'ok',
      claim: { ...CLAIM, name: 'Wages rose 10% in 2024' },
    });
  });

  it('refuses a claim that isn’t in the space the draft names', async () => {
    expect(await checkClaim(CLAIM, graph({ name: CLAIM.name, spaceIds: ['1'.repeat(32)] }))).toEqual({
      kind: 'wrong-space',
    });
  });

  it('says so when the graph can’t be read', async () => {
    const read = vi.fn(async () => {
      throw new Error('api down');
    });
    expect(await checkClaim(CLAIM, read)).toEqual({ kind: 'unavailable' });
  });
});
