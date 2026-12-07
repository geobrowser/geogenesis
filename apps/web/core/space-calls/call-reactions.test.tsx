import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  room: undefined as undefined | { localParticipant: { permissions?: { canPublishData: boolean } } },
  send: vi.fn(),
  onMessage: null as null | ((msg: { payload: Uint8Array }) => void),
}));

vi.mock('@livekit/components-react', () => ({
  useMaybeRoomContext: () => mocks.room,
  useDataChannel: (_topic: string, onMessage: (msg: { payload: Uint8Array }) => void) => {
    mocks.onMessage = onMessage;
    return { send: mocks.send };
  },
}));

const { CallReactions } = await import('./call-reactions');

afterEach(() => {
  cleanup();
  mocks.room = undefined;
  mocks.send.mockReset();
  mocks.onMessage = null;
});

describe('CallReactions', () => {
  it('draws only its children outside a voice room', () => {
    render(<CallReactions>people</CallReactions>);
    expect(screen.getByText('people')).toBeInTheDocument();
    expect(screen.queryByTestId('call-reactions')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send a reaction' })).toBeNull();
  });

  it('sends a reaction on the room’s data channel and floats it, and floats others’', () => {
    mocks.room = { localParticipant: { permissions: { canPublishData: true } } };
    render(<CallReactions>people</CallReactions>);
    fireEvent.click(screen.getByRole('button', { name: 'Send a reaction' }));
    fireEvent.click(screen.getByRole('button', { name: '👏' }));
    expect(mocks.send).toHaveBeenCalledWith(expect.anything(), { reliable: false });
    expect(JSON.parse(new TextDecoder().decode(mocks.send.mock.calls[0]![0]))).toEqual({ emoji: '👏' });
    expect(screen.getByText('👏')).toBeInTheDocument();
    act(() => mocks.onMessage?.({ payload: new TextEncoder().encode(JSON.stringify({ emoji: '🎉' })) }));
    expect(screen.getByText('🎉')).toBeInTheDocument();
  });

  it('shows others’ reactions but no button to a token that cannot publish data', () => {
    mocks.room = { localParticipant: { permissions: { canPublishData: false } } };
    render(<CallReactions>people</CallReactions>);
    expect(screen.getByTestId('call-reactions')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send a reaction' })).toBeNull();
  });
});
