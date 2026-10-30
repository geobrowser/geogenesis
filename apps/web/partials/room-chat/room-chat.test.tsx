import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ROOM_CHAT_COPY, RoomChat } from './room-chat';
import type { RoomChatMessage } from './types';

afterEach(cleanup);

function message(id: string, authorId: string, at: string, overrides: Partial<RoomChatMessage> = {}): RoomChatMessage {
  return {
    id,
    author: { id: authorId, name: authorId.toUpperCase(), avatarUrl: null, avatarSeed: authorId },
    body: `body ${id}`,
    createdAt: at,
    editedAt: null,
    deleted: false,
    ...overrides,
  };
}

const post = (onSend = vi.fn(async () => {})) => ({ kind: 'post' as const, onSend, maxLength: 500 });

describe('RoomChat', () => {
  it('groups one author’s messages close together under one header', () => {
    render(
      <RoomChat
        label="Chat"
        status="ready"
        viewerId={null}
        composer={{ kind: 'none' }}
        messages={[
          message('1', 'ana', '2026-10-30T10:00:00Z'),
          message('2', 'ana', '2026-10-30T10:01:00Z'),
          message('3', 'ben', '2026-10-30T10:02:00Z'),
          message('4', 'ana', '2026-10-30T10:03:00Z'),
        ]}
      />
    );
    expect(screen.getAllByText('ANA')).toHaveLength(2);
    expect(screen.getAllByText('BEN')).toHaveLength(1);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('shows the empty, loading and failed states', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <RoomChat label="Chat" status="loading" viewerId={null} composer={{ kind: 'none' }} messages={[]} />
    );
    expect(screen.getByText(ROOM_CHAT_COPY.loading)).toBeInTheDocument();
    rerender(
      <RoomChat
        label="Chat"
        status="error"
        onRetry={onRetry}
        viewerId={null}
        composer={{ kind: 'none' }}
        messages={[]}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: ROOM_CHAT_COPY.retry }));
    expect(onRetry).toHaveBeenCalled();
    rerender(<RoomChat label="Chat" status="ready" viewerId={null} composer={{ kind: 'none' }} messages={[]} />);
    expect(screen.getByText(ROOM_CHAT_COPY.empty)).toBeInTheDocument();
  });

  it('sends a trimmed message on Enter and clears the box', async () => {
    const onSend = vi.fn(async () => {});
    render(<RoomChat label="Chat" status="ready" viewerId="ana" composer={post(onSend)} messages={[]} />);
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(box, { target: { value: '  hello  ' } });
    await act(async () => {
      fireEvent.keyDown(box, { key: 'Enter' });
    });
    expect(onSend).toHaveBeenCalledWith('hello');
    expect(box).toHaveValue('');
  });

  it('keeps the draft and says so when a send fails', async () => {
    const onSend = vi.fn(async () => {
      throw new Error('nope');
    });
    render(
      <RoomChat
        label="Chat"
        status="ready"
        viewerId="ana"
        composer={post(onSend)}
        messages={[]}
        errorMessage={() => 'Slow down.'}
      />
    );
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(box, { target: { value: 'hello' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ROOM_CHAT_COPY.send }));
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Slow down.');
    expect(box).toHaveValue('hello');
  });

  it('offers edit and delete on the viewer’s own messages only, and delete on all for a host', () => {
    const messages = [message('1', 'ana', '2026-10-30T10:00:00Z'), message('2', 'ben', '2026-10-30T10:10:00Z')];
    const handlers = { onEdit: vi.fn(async () => {}), onDelete: vi.fn(async () => {}) };
    const { rerender } = render(
      <RoomChat label="Chat" status="ready" viewerId="ana" composer={post()} messages={messages} {...handlers} />
    );
    const [own, other] = screen.getAllByTestId('room-chat-message');
    expect(within(own!).getByRole('button', { name: 'Edit message' })).toBeInTheDocument();
    expect(within(own!).getByRole('button', { name: 'Delete message' })).toBeInTheDocument();
    expect(within(other!).queryByRole('button')).toBeNull();

    rerender(
      <RoomChat
        label="Chat"
        status="ready"
        viewerId="ana"
        composer={post()}
        messages={messages}
        canDeleteAny
        {...handlers}
      />
    );
    const hostOther = screen.getAllByTestId('room-chat-message')[1]!;
    expect(within(hostOther).queryByRole('button', { name: 'Edit message' })).toBeNull();
    expect(within(hostOther).getByRole('button', { name: 'Delete message' })).toBeInTheDocument();
  });

  it('matches the viewer across dashed and dashless ids', () => {
    render(
      <RoomChat
        label="Chat"
        status="ready"
        viewerId="AB-CD"
        composer={post()}
        messages={[message('1', 'abcd', '2026-10-30T10:00:00Z')]}
        onDelete={vi.fn(async () => {})}
      />
    );
    expect(screen.getByRole('button', { name: 'Delete message' })).toBeInTheDocument();
  });

  it('edits in place and deletes after confirming', async () => {
    const onEdit = vi.fn(async () => {});
    const onDelete = vi.fn(async () => {});
    render(
      <RoomChat
        label="Chat"
        status="ready"
        viewerId="ana"
        composer={post()}
        messages={[message('1', 'ana', '2026-10-30T10:00:00Z')]}
        onEdit={onEdit}
        onDelete={onDelete}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Edit message' }), { target: { value: 'fixed' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ROOM_CHAT_COPY.save }));
    });
    expect(onEdit).toHaveBeenCalledWith('1', 'fixed');

    fireEvent.click(screen.getByRole('button', { name: 'Delete message' }));
    expect(onDelete).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: ROOM_CHAT_COPY.delete }));
    });
    expect(onDelete).toHaveBeenCalledWith('1');
  });

  it('draws deleted and edited messages, with no actions on a deleted one', () => {
    render(
      <RoomChat
        label="Chat"
        status="ready"
        viewerId="ana"
        composer={post()}
        messages={[
          message('1', 'ana', '2026-10-30T10:00:00Z', { deleted: true, body: '' }),
          message('2', 'ben', '2026-10-30T10:10:00Z', { editedAt: '2026-10-30T10:11:00Z' }),
        ]}
        onDelete={vi.fn(async () => {})}
      />
    );
    expect(screen.getByText(ROOM_CHAT_COPY.deleted)).toBeInTheDocument();
    expect(screen.getByText(`(${ROOM_CHAT_COPY.edited})`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete message' })).toBeNull();
  });

  it('asks a signed-out reader to sign in instead of a composer', () => {
    const onSignIn = vi.fn();
    render(
      <RoomChat
        label="Chat"
        status="ready"
        viewerId={null}
        composer={{ kind: 'sign_in', label: 'Sign in to chat', onSignIn }}
        messages={[]}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sign in to chat' }));
    expect(onSignIn).toHaveBeenCalled();
  });
});
