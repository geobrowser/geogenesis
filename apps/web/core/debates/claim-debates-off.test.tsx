import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { Toast, useToast } from '~/core/hooks/use-toast';

import * as api from './api';
import type { DebateRequestActionResponse, JoinDebateQueueResponse } from './api';
import { CLAIM_DEBATES_OFF_TOAST_MS, ClaimDebatesOffNotice } from './claim-debates-off';
import { useDismissDebateRequest } from './matchmaking/hooks';

vi.mock('~/core/analytics', () => ({ capture: vi.fn(), analyticsContextRevision: () => 0 }));
vi.mock('./hooks', async original => ({
  ...(await original<typeof import('./hooks')>()),
  useGeoChatAuth: () => ({ ready: true, authenticated: true, accountKey: 'acct', getPrivyIdentityToken: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

const dismissed = {
  request: {
    id: 'request-1',
    status: 'pending',
    // geo-chat's space for the claim, which need not be the page's.
    claim: { id: 'row-1', space_id: 'chat-space', claim_entity_id: 'claim-1', claim: 'A claim', description: null },
  },
  match: null,
  debate: null,
} as unknown as DebateRequestActionResponse;

const enabled = { claim: {}, match: null } as unknown as JoinDebateQueueResponse;

/** Stands in for the popup or card: owns its own dismiss mutation, and unmounts with the request. */
function DismissButtons() {
  const dismiss = useDismissDebateRequest();
  return (
    <>
      <button type="button" onClick={() => dismiss.mutate({ requestId: 'request-1', removeIntent: true })}>
        Dismiss forever
      </button>
      <button type="button" onClick={() => dismiss.mutate({ requestId: 'request-1' })}>
        Not now
      </button>
    </>
  );
}

/** Whether a toast is set, which the DOM can't say while the leaving one animates out. */
function ToastState() {
  const [toast] = useToast();
  return <output data-testid="toast-state">{toast ? 'set' : 'none'}</output>;
}

function Harness({ showRequest }: { showRequest: boolean }) {
  return (
    <>
      {showRequest ? <DismissButtons /> : null}
      <Toast />
      <ToastState />
    </>
  );
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <Harness showRequest />
    </QueryClientProvider>
  );
  const hideRequest = () =>
    view.rerender(
      <QueryClientProvider client={client}>
        <Harness showRequest={false} />
      </QueryClientProvider>
    );
  return { hideRequest };
}

describe('the Undo toast after Dismiss forever (GEO-4007)', () => {
  it('still shows when the popup unmounts before the dismiss resolves, and Undo turns the claim back on', async () => {
    const dismiss = deferred<DebateRequestActionResponse>();
    const dismissCall = vi.spyOn(api, 'dismissDebateRequest').mockReturnValue(dismiss.promise);
    const join = vi.spyOn(api, 'joinDebateQueue').mockResolvedValue(enabled);
    const { hideRequest } = setup();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss forever' }));
    await waitFor(() => expect(dismissCall).toHaveBeenCalled());
    expect(dismissCall.mock.calls[0]?.slice(0, 2)).toEqual(['request-1', { remove_intent: true }]);
    // The socket drops the request from the list before the dismiss response lands.
    hideRequest();
    await act(async () => dismiss.resolve(dismissed));

    expect(await screen.findByText('You turned off debates on this claim.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => expect(join).toHaveBeenCalledTimes(1));
    expect(join.mock.calls[0]?.slice(0, 2)).toEqual(['chat-space', 'claim-1']);
    expect(await screen.findByText('You turned debates back on for this claim.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('offers nothing after a plain Not now', async () => {
    vi.spyOn(api, 'dismissDebateRequest').mockResolvedValue(dismissed);
    setup();

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    await act(async () => {});

    expect(screen.queryByText('You turned off debates on this claim.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('turns the claim back on once for a double press, and shows a refusal in the toast', async () => {
    vi.spyOn(api, 'dismissDebateRequest').mockResolvedValue(dismissed);
    const turnOn = deferred<JoinDebateQueueResponse>();
    const join = vi.spyOn(api, 'joinDebateQueue').mockReturnValue(turnOn.promise);
    setup();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss forever' }));
    const undo = await screen.findByRole('button', { name: 'Undo' });
    // Two presses can land before the pending render disables it.
    fireEvent.click(undo);
    fireEvent.click(undo);
    await waitFor(() => expect(undo).toBeDisabled());
    expect(join).toHaveBeenCalledTimes(1);

    await act(async () => turnOn.reject(new Error('Choose Agree or Disagree first.')));
    expect(await screen.findByText('Choose Agree or Disagree first.')).toBeInTheDocument();
  });

  it('stays up past an ordinary toast and then clears itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.spyOn(api, 'dismissDebateRequest').mockResolvedValue(dismissed);
    setup();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss forever' }));
    await screen.findByRole('button', { name: 'Undo' });
    // The app's other toasts clear after 5 s.
    await act(async () => vi.advanceTimersByTime(6_000));
    expect(screen.getByTestId('toast-state')).toHaveTextContent('set');
    await act(async () => vi.advanceTimersByTime(CLAIM_DEBATES_OFF_TOAST_MS));
    expect(screen.getByTestId('toast-state')).toHaveTextContent('none');
  });

  describe('a second Dismiss forever while the first toast is up', () => {
    const second = {
      ...dismissed,
      request: { ...dismissed.request, id: 'request-2', claim: { ...dismissed.request.claim, claim_entity_id: 'claim-2' } },
    } as unknown as DebateRequestActionResponse;

    it('gets a working Undo of its own, even while the first Undo is in flight', async () => {
      vi.spyOn(api, 'dismissDebateRequest').mockResolvedValueOnce(dismissed).mockResolvedValueOnce(second);
      const first = deferred<JoinDebateQueueResponse>();
      const join = vi
        .spyOn(api, 'joinDebateQueue')
        .mockReturnValueOnce(first.promise)
        .mockResolvedValueOnce(enabled);
      setup();

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss forever' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeDisabled());

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss forever' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
      await waitFor(() => expect(join).toHaveBeenCalledTimes(2));
      expect(join.mock.calls[1]?.slice(0, 2)).toEqual(['chat-space', 'claim-2']);
    });

    it('stays up its own full time, not what was left of the first', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.spyOn(api, 'dismissDebateRequest').mockResolvedValueOnce(dismissed).mockResolvedValueOnce(second);
      setup();

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss forever' }));
      await screen.findByRole('button', { name: 'Undo' });
      await act(async () => vi.advanceTimersByTime(8_000));
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss forever' }));
      await act(async () => {});
      await act(async () => vi.advanceTimersByTime(5_000));
      expect(screen.getByTestId('toast-state')).toHaveTextContent('set');
    });
  });
});

describe('ClaimDebatesOffNotice', () => {
  function renderNotice() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <ClaimDebatesOffNotice spaceId="chat-space" claimId="claim-1" />
      </QueryClientProvider>
    );
  }

  it('turns debates back on in the given space, once, and stays pressed until the claim refetches', async () => {
    const join = vi.spyOn(api, 'joinDebateQueue').mockResolvedValue(enabled);
    renderNotice();

    expect(screen.getByText('You turned off debates on this claim.')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: 'Turn back on' });
    expect(button).toHaveAttribute('data-geo-analytics-label', 'Turn claim debates back on');
    fireEvent.click(button);
    fireEvent.click(button);

    await waitFor(() => expect(join).toHaveBeenCalledTimes(1));
    expect(join.mock.calls[0]?.slice(0, 2)).toEqual(['chat-space', 'claim-1']);
    await waitFor(() => expect(button).toBeDisabled());
    fireEvent.click(button);
    expect(join).toHaveBeenCalledTimes(1);
  });

  it('says why when geo-chat refuses, and can be tried again', async () => {
    const join = vi.spyOn(api, 'joinDebateQueue').mockRejectedValueOnce(new Error('Try again in a moment.'));
    renderNotice();

    fireEvent.click(screen.getByRole('button', { name: 'Turn back on' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in a moment.');
    join.mockResolvedValueOnce(enabled);
    fireEvent.click(screen.getByRole('button', { name: 'Turn back on' }));
    await waitFor(() => expect(join).toHaveBeenCalledTimes(2));
  });
});
