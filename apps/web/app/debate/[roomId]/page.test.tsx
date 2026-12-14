import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';
import { HIDDEN_PROPERTY_ID } from '~/core/moderation/hidden';

import Page from './page';

const mocks = vi.hoisted(() => ({ debatesApp: true, fetchEntity: vi.fn() }));
vi.mock('~/core/environment/app-variant', () => ({
  get IS_DEBATES_APP() {
    return mocks.debatesApp;
  },
}));
vi.mock('~/core/io/queries', () => ({ getEntityPage: (...args: unknown[]) => mocks.fetchEntity(...args) }));
vi.mock('./room-page-client', () => ({ DebateRoomPageClient: () => null }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  notFound: () => {
    throw new Error('not-found');
  },
}));

const id = '01a13b2c93b4702384da0926a56c265a';
const open = (query: Record<string, string | string[]> = {}, roomId = id) =>
  Page({
    params: Promise.resolve({ roomId }),
    searchParams: Promise.resolve(query),
  });

beforeEach(() => {
  mocks.debatesApp = true;
  mocks.fetchEntity.mockReturnValue(Effect.succeed(null));
});
afterEach(() => vi.clearAllMocks());

describe('legacy debate shares and live rooms', () => {
  it('opens a published debate in Explore with its original tracking query', async () => {
    mocks.fetchEntity.mockReturnValue(Effect.succeed({ entity: { types: [{ id: DEBATE_TYPE_ID }], values: [] } }));
    await expect(open({ utm_source: 'x', tag: ['a', 'b'] })).rejects.toThrow(
      `redirect:/explore?utm_source=x&tag=a&tag=b&entry=${id}`
    );
  });
  it('keeps live rooms when no published debate has that id', async () => {
    expect((await open()).props.roomId).toBe(id);
  });
  it('does not look up explicit lobby links or change Genesis room links', async () => {
    expect((await open({ via: 'lobby' })).props.roomId).toBe(id);
    mocks.debatesApp = false;
    expect((await open()).props.roomId).toBe(id);
    expect(mocks.fetchEntity).not.toHaveBeenCalled();
  });
  it('keeps room access working when the graph fails', async () => {
    mocks.fetchEntity.mockReturnValue(Effect.fail(new Error('offline')));
    expect((await open()).props.roomId).toBe(id);
  });
  it('bounds a stalled graph lookup so live room access remains available', async () => {
    mocks.fetchEntity.mockReturnValue(Effect.never);
    expect((await open()).props.roomId).toBe(id);
  });
  it.each([
    { types: [], values: [] },
    { types: [{ id: DEBATE_TYPE_ID }], values: [{ property: { id: HIDDEN_PROPERTY_ID }, value: 'true' }] },
  ])('does not open non-debate or hidden graph entities in Explore', async entity => {
    mocks.fetchEntity.mockReturnValue(Effect.succeed({ entity }));
    expect((await open()).props.roomId).toBe(id);
  });
  it('rejects invalid ids before querying the graph', async () => {
    await expect(open({}, 'bad-id')).rejects.toThrow('not-found');
    expect(mocks.fetchEntity).not.toHaveBeenCalled();
  });
});
