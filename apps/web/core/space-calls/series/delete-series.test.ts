import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';

import * as React from 'react';

import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CALL_SCHEMA } from '~/core/community-calls/constants';
import { GeoChatRequestError } from '~/core/debates/api';

import { spaceCallKeys } from '../query-keys';

type Publish = {
  values: { property: { id: string }; isDeleted?: boolean }[];
  proposalId: string;
  onSuccess: () => void;
};
const mocks = vi.hoisted(() => ({
  outcome: 'executed',
  refresh: vi.fn(),
  publish: vi.fn(),
  publishes: true,
  relations: vi.fn(),
  entity: vi.fn(),
}));

vi.mock('~/core/debates/hooks', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/debates/hooks')>()),
  useGeoChatAuth: () => ({ accountKey: 'acct', getPrivyIdentityToken: vi.fn() }),
}));
vi.mock('~/core/hooks/use-publish', () => ({
  usePublish: () => ({
    makeProposal: async (options: Publish) => {
      mocks.publish(options);
      if (mocks.publishes) options.onSuccess();
    },
  }),
}));
vi.mock('~/core/io/queries', () => ({
  getRelationsByFromEntityId: () => mocks.relations(),
  getEntity: () => mocks.entity(),
}));
vi.mock('./schedule-outcome', () => ({ readScheduleOutcome: async () => mocks.outcome }));
vi.mock('../api', () => ({ refreshCallSeries: (...args: unknown[]) => mocks.refresh(...args) }));

const { useDeleteCallSeries } = await import('./delete-series');
const { useRemovedCallSeries, useForgetRemovedCallSeries, removedSeriesKey } = await import('./removed-series');

const key = spaceCallKeys.viewerList('space1', 'acct');
const rows = { calls: [{ call_id: 'call1' }] };

function setup() {
  const client = new QueryClient();
  client.setQueryData(key, rows);
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client }, children);
  const hook = renderHook(
    () => ({
      remove: useDeleteCallSeries('space1'),
      removed: useRemovedCallSeries(),
      forget: useForgetRemovedCallSeries('space1'),
    }),
    { wrapper }
  );
  return { client, hook };
}

type Hook = ReturnType<typeof setup>['hook'];
const run = (hook: Hook) =>
  act(() => hook.result.current.remove.mutateAsync({ seriesId: 'series1', name: 'Weekly' }).catch(() => 'failed'));

const scheduled = (value: string, spaceId = 'space1') =>
  Effect.succeed({ values: [{ property: { id: CALL_SCHEMA.MEETING_TIME_PROPERTY }, spaceId, value }] });

beforeEach(() => {
  mocks.entity.mockReturnValue(scheduled('DTSTART:20261203T160000Z'));
  mocks.relations.mockReturnValue(Effect.succeed([]));
  mocks.refresh.mockResolvedValue({ pending: true, series: [] });
});
afterEach(() => {
  mocks.outcome = 'executed';
  mocks.publishes = true;
  mocks.refresh.mockReset();
  mocks.publish.mockReset();
  mocks.relations.mockReset();
  mocks.entity.mockReset();
  const { hook } = setup();
  act(() => hook.result.current.forget('series1'));
});

describe('useDeleteCallSeries', () => {
  it('unsets the series and its count, then hides it and tells geo-chat once executed', async () => {
    const { client, hook } = setup();
    expect(await run(hook)).toBe('executed');
    const { values, proposalId } = mocks.publish.mock.calls[0][0] as Publish;
    expect(proposalId).toMatch(/^[0-9a-f]{32}$/);
    expect(values.every(value => value.isDeleted)).toBe(true);
    const unset = values.map(value => value.property.id);
    expect(unset).toContain(CALL_SCHEMA.MEETING_TIME_PROPERTY);
    expect(unset).toContain(CALL_SCHEMA.AUTO_PUBLISH_AHEAD_PROPERTY);
    expect(mocks.refresh).toHaveBeenCalledWith(
      'space1',
      { series_id: 'series1', removed: true },
      expect.anything(),
      'acct'
    );
    expect(hook.result.current.removed).toHaveProperty([removedSeriesKey('space1', 'series1')]);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it('remembers the schedules it had, on the graph and as listed', async () => {
    const { client, hook } = setup();
    client.setQueryData(key, { calls: [], series: [{ series_id: 'series1', schedule: 'LISTED' }] });
    await run(hook);
    expect(hook.result.current.removed[removedSeriesKey('space1', 'series1')]?.schedules).toEqual([
      'DTSTART:20261203T160000Z',
      'LISTED',
    ]);
  });

  it.each(['pending', 'unknown'])('changes nothing when the deletion is only %s', async outcome => {
    mocks.outcome = outcome;
    const { client, hook } = setup();
    expect(await run(hook)).toBe(outcome);
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(hook.result.current.removed).not.toHaveProperty([removedSeriesKey('space1', 'series1')]);
    expect(client.getQueryData(key)).toBe(rows);
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  });

  it('fails, and changes nothing, when the publish was refused or rejected', async () => {
    mocks.publishes = false;
    const { hook } = setup();
    expect(await run(hook)).toBe('failed');
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(hook.result.current.removed).not.toHaveProperty([removedSeriesKey('space1', 'series1')]);
  });

  it('does not publish without the series’ blocks, which it deletes too', async () => {
    mocks.relations.mockReturnValue(Effect.fail(new Error('graph down')));
    const { hook } = setup();
    expect(await run(hook)).toBe('failed');
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('brings the series back and fails when only another space has it', async () => {
    mocks.refresh.mockRejectedValue(new GeoChatRequestError('no', 'call_series_not_found', 404));
    const { hook } = setup();
    expect(await run(hook)).toBe('failed');
    expect(hook.result.current.removed).not.toHaveProperty([removedSeriesKey('space1', 'series1')]);
  });

  it('retries without a second proposal while the index still has the deleted schedule', async () => {
    mocks.refresh.mockRejectedValue(new GeoChatRequestError('no', 'call_series_not_found', 404));
    const { hook } = setup();
    await run(hook);
    await run(hook);
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });

  it('publishes again once the series has been scheduled again', async () => {
    const { hook } = setup();
    await run(hook);
    mocks.entity.mockReturnValue(scheduled('DTSTART:20261210T160000Z'));
    await run(hook);
    expect(mocks.publish).toHaveBeenCalledTimes(2);
    act(() => hook.result.current.forget('series1'));
    await run(hook);
    expect(mocks.publish).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['unset', () => Effect.succeed({ values: [] })],
    ['only in another space', () => scheduled('DTSTART:20261203T160000Z', 'space2')],
  ])('publishes nothing for a schedule %s, and still tells geo-chat', async (_name, entity) => {
    mocks.entity.mockReturnValue(entity());
    const { hook } = setup();
    expect(await run(hook)).toBe('executed');
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('publishes when the graph’s index has no such entity yet, and not when it cannot be read', async () => {
    mocks.entity.mockReturnValue(Effect.succeed(null));
    const { hook } = setup();
    expect(await run(hook)).toBe('executed');
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    mocks.entity.mockReturnValue(Effect.fail(new Error('graph down')));
    expect(await run(hook)).toBe('failed');
    expect(mocks.publish).toHaveBeenCalledTimes(1);
  });

  it('can be deleted again after an unexecuted deletion', async () => {
    mocks.outcome = 'pending';
    const { hook } = setup();
    await run(hook);
    mocks.outcome = 'executed';
    expect(await run(hook)).toBe('executed');
    expect(mocks.publish).toHaveBeenCalledTimes(2);
  });

  it('keeps it hidden on an older geo-chat’s 404, which has no code', async () => {
    mocks.refresh.mockRejectedValue(new GeoChatRequestError('no', null, 404));
    const { hook } = setup();
    expect(await run(hook)).toBe('executed');
    expect(hook.result.current.removed).toHaveProperty([removedSeriesKey('space1', 'series1')]);
  });

  it('stays hidden when the refresh fails, as the sweep applies it', async () => {
    mocks.refresh.mockRejectedValue(new Error('503'));
    const { hook } = setup();
    expect(await run(hook)).toBe('executed');
    expect(hook.result.current.removed).toHaveProperty([removedSeriesKey('space1', 'series1')]);
  });
});
