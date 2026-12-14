import { describe, expect, it, vi } from 'vitest';

import Page from './page';

vi.mock('./room-page-client', () => ({ DebateRoomPageClient: () => null }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));

const id = '01a13b2c93b4702384da0926a56c265a';

// A published debate's old link at this path is sent on by `proxy.ts` (`debate-link.test.ts`).
describe('the debate room route', () => {
  it('opens the room straight away', async () => {
    expect((await Page({ params: Promise.resolve({ roomId: id }) })).props.roomId).toBe(id);
  });
  it('rejects an id that is not one', async () => {
    await expect(Page({ params: Promise.resolve({ roomId: 'bad-id' }) })).rejects.toThrow('not-found');
  });
});
