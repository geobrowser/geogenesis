/** Who wrote a message, as the chat view draws them. */
export type RoomChatAuthor = {
  id: string;
  name: string;
  /** An `ipfs://` or https URL; the generated avatar when missing. */
  avatarUrl: string | null;
  /** Seeds the generated avatar, so a person keeps the same one across rooms. */
  avatarSeed: string;
};

export type RoomChatMessage = {
  id: string;
  author: RoomChatAuthor;
  body: string;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  /** Sent from this tab, not yet confirmed by the server. */
  pending?: boolean;
};

/** What sits under the messages. */
export type RoomChatComposer =
  | { kind: 'post'; onSend: (body: string) => Promise<void>; maxLength: number; placeholder?: string }
  /** Reading is open, posting needs an account. */
  | { kind: 'sign_in'; label: string; onSignIn: () => void }
  /** Posting is not offered here, with a line saying why. */
  | { kind: 'closed'; reason: string }
  /** Read-only with nothing to say about it, as a published debate's chat. */
  | { kind: 'none' };

export type RoomChatStatus = 'loading' | 'error' | 'ready';
