import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { DebateWatcherCount } from './debate-watcher-count';
import { debateWatcherCountKey } from './lobby-watchers-state';

vi.mock('~/core/state/feature-flags', () => ({ useFeatureFlag: () => true }));

afterEach(cleanup);

describe('DebateWatcherCount', () => {
  it('seeds from the debate read, follows events, and never clears on a null seed', async () => {
    const client = new QueryClient();
    const view = (seed: number | null | undefined) => (
      <QueryClientProvider client={client}>
        <DebateWatcherCount debateId="D-1" seed={seed} />
      </QueryClientProvider>
    );
    const { rerender } = render(view(2));
    await act(async () => {});
    expect(screen.getByTestId('debate-watcher-count')).toHaveTextContent('2 watching');

    await act(async () => {
      client.setQueryData(debateWatcherCountKey('D-1'), 5);
    });
    expect(screen.getByTestId('debate-watcher-count')).toHaveTextContent('5 watching');

    await act(async () => rerender(view(null)));
    expect(screen.getByTestId('debate-watcher-count')).toHaveTextContent('5 watching');

    await act(async () => rerender(view(0)));
    expect(screen.queryByTestId('debate-watcher-count')).toBeNull();
  });
});
