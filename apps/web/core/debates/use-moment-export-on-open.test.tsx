import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';

import { StrictMode } from 'react';
import type { ReactNode } from 'react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DebateMediaResponse } from './api';
import { debateQueryKeys, useDebateMedia, useRequestDebateMomentExport } from './hooks';
import { useMomentExportOnOpen } from './use-moment-export-on-open';

const mocks = vi.hoisted(() => ({
  authenticated: false,
  getDebateMedia: vi.fn(),
  requestDebateMomentExport: vi.fn(),
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ ready: true, authenticated: mocks.authenticated, user: { id: 'user-a' } }),
}));
vi.mock('~/core/auth/identity-token', () => ({
  getCachedIdentityToken: vi.fn(),
  useIdentityTokenSync: vi.fn(),
}));
vi.mock('./space-debate-support', () => ({ useSpaceDebateSupport: () => 'indexed' }));
vi.mock('./debate-gateway', () => ({
  useDebateGatewayScope: vi.fn(),
  useDebateGatewaySnapshot: () => ({ status: 'ready', paused: false }),
}));
vi.mock('./api', async importOriginal => ({
  ...(await importOriginal<typeof import('./api')>()),
  getDebateMedia: mocks.getDebateMedia,
  requestDebateMomentExport: mocks.requestDebateMomentExport,
}));

type Status = 'unavailable' | 'preparing' | 'ready';
const media = (status: Status): DebateMediaResponse =>
  ({
    job: null,
    artifacts: [],
    transcript_segment_count: 0,
    layout: null,
    whisper_model_id: null,
    moment_export: { status, moment_count: 5, reduced_clips: 0 },
  }) as unknown as DebateMediaResponse;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => (resolve = r));
  return { promise, resolve };
}

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const statusOf = (id: string) =>
    client.getQueryData<DebateMediaResponse>(debateQueryKeys.media(id))?.moment_export?.status;
  return { client, wrapper, statusOf };
}

/** The download step as the share dialog and the post-debate prompt wire it. */
function useDownloadStep({ debateId, open }: { debateId: string; open: boolean }) {
  const read = useDebateMedia(debateId, true, { pollMomentExport: open });
  useMomentExportOnOpen(debateId, open, read.refetch);
  return read;
}

beforeEach(() => {
  mocks.authenticated = false;
  mocks.getDebateMedia.mockReset();
  mocks.requestDebateMomentExport.mockReset();
});

// GEO-3925, review round on the render-on-request change.
describe('moments files on request', () => {
  it("files a request's answer under its own debate when the step moves on to another", async () => {
    const { wrapper, statusOf } = setup();
    mocks.getDebateMedia.mockImplementation(async (id: string) => media(id === 'debate-a' ? 'unavailable' : 'ready'));
    const answerA = deferred<DebateMediaResponse>();
    mocks.requestDebateMomentExport.mockReturnValue(answerA.promise);

    const { rerender } = renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    expect(mocks.requestDebateMomentExport.mock.calls[0][0]).toBe('debate-a');

    rerender({ debateId: 'debate-b', open: true });
    await waitFor(() => expect(statusOf('debate-b')).toBe('ready'));
    await act(async () => answerA.resolve(media('preparing')));

    expect(statusOf('debate-a')).toBe('preparing');
    expect(statusOf('debate-b')).toBe('ready');
    expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1);
  });

  it("does not ask for the next debate on the strength of the last one's read", async () => {
    const { wrapper } = setup();
    const readA = deferred<DebateMediaResponse>();
    mocks.getDebateMedia.mockImplementation((id: string) =>
      id === 'debate-a' ? readA.promise : Promise.resolve(media('ready'))
    );
    mocks.requestDebateMomentExport.mockResolvedValue(media('preparing'));

    const { rerender } = renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    rerender({ debateId: 'debate-b', open: true });
    await act(async () => readA.resolve(media('unavailable')));
    await waitFor(() =>
      expect(mocks.getDebateMedia).toHaveBeenCalledWith('debate-b', undefined, null, expect.anything())
    );

    expect(mocks.requestDebateMomentExport).not.toHaveBeenCalled();
  });

  it('asks once when the step is closed and reopened before the first read comes back', async () => {
    const { wrapper } = setup();
    const reads: Array<ReturnType<typeof deferred<DebateMediaResponse>>> = [];
    mocks.getDebateMedia.mockImplementation(() => {
      const read = deferred<DebateMediaResponse>();
      reads.push(read);
      return read.promise;
    });
    mocks.requestDebateMomentExport.mockResolvedValue(media('preparing'));

    const { rerender } = renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    rerender({ debateId: 'debate-a', open: false });
    rerender({ debateId: 'debate-a', open: true });
    await act(async () => reads.forEach(read => read.resolve(media('unavailable'))));
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    await act(async () => new Promise(r => setTimeout(r, 0)));

    expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1);
  });

  it('keeps the answer when an older read of the media lands after it', async () => {
    const { client, wrapper, statusOf } = setup();
    mocks.getDebateMedia.mockResolvedValueOnce(media('unavailable'));
    const answer = deferred<DebateMediaResponse>();
    mocks.requestDebateMomentExport.mockReturnValue(answer.promise);

    renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    // Another read leaves before the request is answered and comes back after.
    const olderRead = deferred<DebateMediaResponse>();
    mocks.getDebateMedia.mockReturnValueOnce(olderRead.promise);
    void client.refetchQueries({ queryKey: debateQueryKeys.media('debate-a') });
    await waitFor(() => expect(mocks.getDebateMedia).toHaveBeenCalledTimes(2));

    await act(async () => answer.resolve(media('preparing')));
    await act(async () => olderRead.resolve(media('unavailable')));

    expect(statusOf('debate-a')).toBe('preparing');
  });

  // Writing the answer cancels the reopened step's read, which then hands back the older `unavailable`.
  it('does not ask again when the answer cuts short the read of a reopened step', async () => {
    const { wrapper, statusOf } = setup();
    mocks.getDebateMedia.mockResolvedValueOnce(media('unavailable'));
    const answer = deferred<DebateMediaResponse>();
    mocks.requestDebateMomentExport.mockReturnValueOnce(answer.promise).mockResolvedValue(media('preparing'));

    const { rerender } = renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    const reopenRead = deferred<DebateMediaResponse>();
    mocks.getDebateMedia.mockReturnValueOnce(reopenRead.promise);
    rerender({ debateId: 'debate-a', open: false });
    rerender({ debateId: 'debate-a', open: true });
    await waitFor(() => expect(mocks.getDebateMedia).toHaveBeenCalledTimes(2));

    await act(async () => answer.resolve(media('preparing')));
    await act(async () => reopenRead.resolve(media('preparing')));
    await act(async () => new Promise(r => setTimeout(r, 0)));

    expect(statusOf('debate-a')).toBe('preparing');
    expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1);
  });

  it('asks once per opening under StrictMode double effects', async () => {
    const { wrapper: inner } = setup();
    const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{inner({ children })}</StrictMode>;
    mocks.getDebateMedia.mockResolvedValue(media('unavailable'));
    mocks.requestDebateMomentExport.mockResolvedValue(media('unavailable'));

    renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    await act(async () => new Promise(r => setTimeout(r, 0)));

    expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1);
  });

  it('asks again on a later opening when the last request was refused', async () => {
    const { wrapper } = setup();
    mocks.getDebateMedia.mockResolvedValue(media('unavailable'));
    mocks.requestDebateMomentExport.mockResolvedValue(media('unavailable'));

    const { rerender } = renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    rerender({ debateId: 'debate-a', open: false });
    rerender({ debateId: 'debate-a', open: true });

    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(2));
    expect(mocks.requestDebateMomentExport.mock.calls[1][0]).toBe('debate-a');
  });

  it('asks again on a later opening when the last request failed', async () => {
    const { wrapper } = setup();
    mocks.getDebateMedia.mockResolvedValue(media('unavailable'));
    mocks.requestDebateMomentExport.mockRejectedValueOnce(new Error('geo-chat down'));
    mocks.requestDebateMomentExport.mockResolvedValue(media('preparing'));

    const { rerender } = renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    await act(async () => new Promise(r => setTimeout(r, 0)));
    rerender({ debateId: 'debate-a', open: false });
    rerender({ debateId: 'debate-a', open: true });

    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(2));
  });

  it("asks for the next debate while the last one's request is still out", async () => {
    const { wrapper } = setup();
    mocks.getDebateMedia.mockResolvedValue(media('unavailable'));
    const answerA = deferred<DebateMediaResponse>();
    mocks.requestDebateMomentExport.mockReturnValueOnce(answerA.promise).mockResolvedValue(media('preparing'));

    const { rerender } = renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });
    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
    rerender({ debateId: 'debate-b', open: true });

    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(2));
    expect(mocks.requestDebateMomentExport.mock.calls[1][0]).toBe('debate-b');
    await act(async () => answerA.resolve(media('preparing')));
  });

  // An earlier request's `preparing` or `ready` stays in the cache; a new reel puts the server back
  // to `unavailable`, and the opening's own read is what the ask goes on.
  it('asks when the read says unavailable although the cache held an earlier ready', async () => {
    const { client, wrapper } = setup();
    client.setQueryData(debateQueryKeys.media('debate-a'), media('ready'));
    mocks.getDebateMedia.mockResolvedValue(media('unavailable'));
    mocks.requestDebateMomentExport.mockResolvedValue(media('preparing'));

    renderHook(useDownloadStep, { wrapper, initialProps: { debateId: 'debate-a', open: true } });

    await waitFor(() => expect(mocks.requestDebateMomentExport).toHaveBeenCalledTimes(1));
  });
});

describe('useRequestDebateMomentExport', () => {
  it('sends a token only when the viewer is signed in', async () => {
    const { wrapper } = setup();
    mocks.requestDebateMomentExport.mockResolvedValue(media('preparing'));

    const signedOut = renderHook(() => useRequestDebateMomentExport(), { wrapper });
    await act(async () => signedOut.result.current.mutateAsync('debate-a'));
    expect(mocks.requestDebateMomentExport).toHaveBeenLastCalledWith('debate-a', undefined, null);

    mocks.authenticated = true;
    const signedIn = renderHook(() => useRequestDebateMomentExport(), { wrapper });
    await act(async () => signedIn.result.current.mutateAsync('debate-a'));
    expect(mocks.requestDebateMomentExport).toHaveBeenLastCalledWith('debate-a', expect.any(Function), 'user-a');
  });
});
