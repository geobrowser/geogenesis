import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ResizeObserverStub } from '~/core/debates/resize-observer-fixtures';

window.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

const mocks = vi.hoisted(() => ({
  call: vi.fn(),
  series: vi.fn(),
  toast: vi.fn(),
  callState: {} as object,
  seriesState: {} as object,
}));
vi.mock('~/core/hooks/use-toast', () => ({ useSetToast: () => mocks.toast }));
vi.mock('~/core/debates/lobbies/open-lobby-dialog', () => ({
  LobbyDialogFrame: ({ children }: { children: React.ReactNode }) => <div role="dialog">{children}</div>,
}));
vi.mock('~/core/space-calls/series/delete-call', () => ({
  deleteCallErrorMessage: () => 'This call is already open.',
  useDeleteSpaceCall: () => ({ mutateAsync: mocks.call, reset: vi.fn(), ...mocks.callState }),
}));
vi.mock('~/core/space-calls/series/delete-series', () => ({
  isSeriesOfAnotherSpace: (error: unknown) => error === 'elsewhere',
  useDeleteCallSeries: () => ({ mutateAsync: mocks.series, reset: vi.fn(), ...mocks.seriesState }),
}));

const { CallManageMenu, DeleteCallDialog, DELETE_CALL_COPY: COPY } = await import('./delete-call-dialog');

afterEach(() => {
  cleanup();
  mocks.callState = {};
  mocks.seriesState = {};
  for (const mock of [mocks.call, mocks.series, mocks.toast]) mock.mockReset();
});

const call = {
  spaceId: 'space1',
  callId: 'call1',
  name: 'Weekly',
  startsAt: '2026-12-02T15:00:00Z',
  seriesId: 'series1',
  seriesName: 'Weekly',
  oneOff: false,
};

function open(what: 'call' | 'series', extra = {}) {
  const onClose = vi.fn();
  const onDeleted = vi.fn();
  render(<DeleteCallDialog target={{ call: { ...call, ...extra }, what }} onClose={onClose} onDeleted={onDeleted} />);
  return { onClose, onDeleted };
}

const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole('button', { name })));

describe('DeleteCallDialog', () => {
  it('deletes one call only on confirm, then says so', async () => {
    mocks.call.mockResolvedValue({});
    const { onClose, onDeleted } = open('call');
    expect(mocks.call).not.toHaveBeenCalled();
    expect(screen.getByText('The rest of the series is kept.')).toBeInTheDocument();
    await press(COPY.confirmCall);
    expect(mocks.call).toHaveBeenCalledWith('call1');
    expect(mocks.series).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
    expect(onDeleted).toHaveBeenCalled();
  });

  it('stays open with the reason when it could not', async () => {
    mocks.call.mockRejectedValue(new Error('409'));
    mocks.callState = { isError: true };
    const { onClose, onDeleted } = open('call');
    await press(COPY.confirmCall);
    expect(screen.getByRole('alert')).toHaveTextContent('already open');
    expect(onClose).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it('names what deleting a series keeps', async () => {
    mocks.series.mockResolvedValue('executed');
    const { onDeleted } = open('series');
    expect(screen.getByText(COPY.seriesKept)).toBeInTheDocument();
    await press(COPY.confirmSeries);
    expect(mocks.series).toHaveBeenCalledWith({ seriesId: 'series1', name: 'Weekly' });
    expect(onDeleted).toHaveBeenCalled();
  });

  it.each([
    ['pending', COPY.pending],
    ['unknown', COPY.unknown],
  ])('says a %s deletion changed nothing, and does not report a delete', async (outcome, text) => {
    mocks.series.mockResolvedValue(outcome);
    const { onClose, onDeleted } = open('series');
    await press(COPY.confirmSeries);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
    cleanup();
    mocks.seriesState = { data: outcome };
    open('series');
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: COPY.governance })).toHaveAttribute('href', '/space/space1/governance');
  });

  it('offers a one-off’s series delete first, and the call alone', async () => {
    mocks.series.mockResolvedValue('executed');
    mocks.call.mockResolvedValue({});
    open('call', { oneOff: true });
    expect(screen.getByText(COPY.oneOffDeleteBody)).toBeInTheDocument();
    expect(screen.getByText(COPY.oneOffCancelBody)).toBeInTheDocument();
    await press(COPY.oneOffDelete);
    expect(mocks.series).toHaveBeenCalledWith({ seriesId: 'series1', name: 'Weekly' });
    await press(COPY.oneOffCancel);
    expect(mocks.call).toHaveBeenCalledWith('call1');
  });

  it('says a deleted series may still list its calls, with nothing to try again', () => {
    mocks.seriesState = { isError: true, error: 'elsewhere' };
    open('series');
    expect(screen.getByText(COPY.elsewhere)).toBeInTheDocument();
    expect(screen.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.close]);
    cleanup();
    mocks.seriesState = { isError: true, error: 'other' };
    open('series');
    expect(screen.getByRole('alert')).toHaveTextContent(COPY.seriesFailed);
  });

  it('cannot be confirmed twice while deleting', () => {
    mocks.seriesState = { isPending: true };
    open('series');
    expect(screen.getByRole('button', { name: COPY.deleting })).toBeDisabled();
    expect(screen.getByRole('button', { name: COPY.keep })).toBeDisabled();
  });
});

describe('CallManageMenu', () => {
  it.each([
    ['a series', false, 2],
    ['a one-off', true, 1],
  ])('lists what can be deleted for %s', (_name, oneOff, items) => {
    const onPick = vi.fn();
    render(<CallManageMenu call={{ ...call, oneOff }} onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Manage call: Weekly' }));
    expect(screen.getAllByRole('button', { name: /^Delete/ })).toHaveLength(items);
    fireEvent.click(screen.getByRole('button', { name: COPY.deleteCall }));
    expect(onPick).toHaveBeenCalledWith({ call: { ...call, oneOff }, what: 'call' });
  });
});
