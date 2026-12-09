import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('~/core/space-calls/space-call-page', () => ({ SpaceCallPage: () => null }));

const { default: SpaceCallRoute } = await import('./page');

const SPACE_ID = 'a19c345ab9866679b001d7d2138d88a1';

describe('Space call route', () => {
  // `/calls/series` with no series id falls through to here; it is no call.
  it('is not found for a call id that is no id, such as "series"', async () => {
    await expect(SpaceCallRoute({ params: Promise.resolve({ id: SPACE_ID, callId: 'series' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND'
    );
    await expect(
      SpaceCallRoute({ params: Promise.resolve({ id: SPACE_ID, callId: 'b29c345ab9866679b001d7d2138d88a1' }) })
    ).resolves.toBeTruthy();
  });
});
