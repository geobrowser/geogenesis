import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LensChannel, PageMessage } from '~/core/lens/handoff';
import { CLAIM, EXACT_ANCHOR, testDraft, testWire } from '~/core/lens/test-draft';

import { PublishWindow } from './publish-window';

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const NONCE = 'q4Zr8uXk1Lw0aT3pVb6sYc9dHe2fGj5mNo7RtUvWx-_';
const SPACE = '66666666666666666666666666666666';

const mocks = vi.hoisted(() => ({
  privy: { ready: true, authenticated: true },
  space: { personalSpaceId: '66666666666666666666666666666666' as string | null, isRegistered: true },
  pending: { isPending: false, topicId: null },
  signIn: vi.fn(),
  address: '0xabc' as string | null,
  publish: vi.fn(),
  checkClaim: vi.fn(),
}));

vi.mock('~/core/wallet/auth-hooks', () => ({ usePrivy: () => mocks.privy }));
vi.mock('~/core/hooks/use-privy-sign-in', () => ({ usePrivySignIn: () => mocks.signIn }));
vi.mock('~/core/wallet/account-readiness', () => ({ useAccountAddress: () => mocks.address }));
vi.mock('~/core/hooks/use-geo-profile', () => ({ useGeoProfile: () => ({ profile: { name: 'Ada' } }) }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({ usePersonalSpaceId: () => mocks.space }));
vi.mock('~/core/state/pending-personal-space', () => ({ usePendingPersonalSpace: () => mocks.pending }));
vi.mock('~/core/lens/use-publish-flag', () => ({
  usePublishFlag: () => mocks.publish,
  FlagSpaceNotReadyError: class extends Error {},
  FlagSignerChangedError: class FlagSignerChangedError extends Error {},
}));
vi.mock('~/core/lens/claim-check', () => ({ checkClaim: mocks.checkClaim }));

/** An extension that answers hello with the draft, account with `bound`, and records everything. */
function extension(
  reply: unknown = { type: 'draft', v: 1, draft: testWire() },
  accountReply: unknown = { type: 'bound', v: 1 }
) {
  const sent: PageMessage[] = [];
  const channel: LensChannel = async message => {
    sent.push(message);
    if (message.type === 'hello') return reply;
    if (message.type === 'account') return accountReply;
    return { type: 'ok', v: 1 };
  };
  return { sent, channelFor: vi.fn(() => channel) };
}

const ACCOUNT = { type: 'account', v: 1, nonce: NONCE, spaceId: SPACE };
const types = (sent: PageMessage[]) => sent.map(m => m.type);

function openWindow(hash = `#n=${NONCE}&x=${EXT}`) {
  window.history.replaceState(null, '', `/lens/publish${hash}`);
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_GEO_LENS_EXTENSION_IDS', EXT);
  window.sessionStorage.clear();
  mocks.privy = { ready: true, authenticated: true };
  mocks.space = { personalSpaceId: SPACE, isRegistered: true };
  mocks.pending = { isPending: false, topicId: null };
  mocks.publish.mockReset();
  mocks.signIn.mockReset();
  mocks.checkClaim.mockReset();
  mocks.address = '0xabc';
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('PublishWindow', () => {
  it('asks the extension for the draft and shows everything that becomes public', async () => {
    openWindow();
    const ext = extension();
    render(<PublishWindow channelFor={ext.channelFor} />);

    expect((await screen.findByTestId('lens-note')).textContent).toContain(testDraft().note);
    expect(screen.getByTestId('lens-quote').textContent).toContain(
      'In its report the government raised wages by 10 percent.'
    );
    expect(screen.getByTestId('lens-page-url').textContent).toContain(testDraft().page.url);
    expect(screen.getByTestId('lens-sources').textContent).toContain(testDraft().sources[0]!);
    expect(screen.getByTestId('lens-author').textContent).toContain('Ada');
    expect(screen.getByTestId('lens-quote').querySelector('sup')?.textContent).toBe('10');
    expect(ext.channelFor).toHaveBeenCalledWith(EXT);
    expect(ext.sent).toEqual([{ type: 'hello', v: 1, nonce: NONCE }]);
    expect(window.location.hash).toBe('');
  });

  it('previews the page’s exact words, raised runs included', async () => {
    openWindow();
    render(
      <PublishWindow
        channelFor={extension({ type: 'draft', v: 1, draft: testWire({ anchor: EXACT_ANCHOR }) }).channelFor}
      />
    );
    const quote = await screen.findByTestId('lens-quote');
    expect(quote.textContent).toBe(EXACT_ANCHOR.prefix.text + EXACT_ANCHOR.quote.text + EXACT_ANCHOR.suffix.text);
    expect(quote.querySelector('mark')?.textContent).toBe(EXACT_ANCHOR.quote.text);
    expect(quote.querySelector('sup')?.textContent).toBe('2');
  });

  it('publishes only on confirm, then reports the flag id', async () => {
    openWindow();
    const ext = extension();
    const flag = {
      id: testDraft().flagId,
      spaceId: SPACE,
      replyTo: { entityId: 'e'.repeat(32), spaceId: 's'.repeat(32) },
    };
    mocks.publish.mockResolvedValue(flag);
    render(<PublishWindow channelFor={ext.channelFor} />);

    await screen.findByTestId('lens-note');
    expect(mocks.publish).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await screen.findByTestId('lens-published');
    expect(mocks.publish).toHaveBeenCalledWith(
      testDraft(),
      expect.objectContaining({ signer: '0xabc', spaceId: SPACE })
    );
    await waitFor(() =>
      expect(ext.sent).toContainEqual({ type: 'published', v: 1, nonce: NONCE, id: flag.id, spaceId: SPACE })
    );
    expect(window.sessionStorage.length).toBe(0);
  });

  it('reports a failure and lets the reader try again', async () => {
    openWindow();
    const ext = extension();
    mocks.publish.mockRejectedValueOnce(new Error('bundler down'));
    render(<PublishWindow channelFor={ext.channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByTestId('lens-error');
    expect(ext.sent).toContainEqual({ type: 'failed', v: 1, nonce: NONCE, reason: 'Error' });

    mocks.publish.mockResolvedValueOnce({
      id: testDraft().flagId,
      spaceId: SPACE,
      replyTo: { entityId: 'e', spaceId: 's' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('lens-published');
    expect(mocks.publish).toHaveBeenCalledTimes(2);
  });

  it('reports cancel and publishes nothing', async () => {
    openWindow();
    const ext = extension();
    render(<PublishWindow channelFor={ext.channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await screen.findByTestId('lens-cancelled');
    expect(ext.sent).toContainEqual({ type: 'cancelled', v: 1, nonce: NONCE, attempted: false });
    expect(screen.getByTestId('lens-cancelled').textContent).toContain('Nothing was published');
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('binds the reader’s account with the extension before any write', async () => {
    openWindow();
    const ext = extension();
    mocks.publish.mockImplementation(async () => {
      expect(types(ext.sent)).toEqual(['hello', 'account']);
      return { id: testDraft().flagId, spaceId: SPACE, replyTo: { entityId: 'e', spaceId: 's' } };
    });
    render(<PublishWindow channelFor={ext.channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByTestId('lens-published');
    expect(ext.sent[1]).toEqual(ACCOUNT);
    expect(mocks.publish).toHaveBeenCalledTimes(1);
  });

  it('publishes nothing when the flag was started under another account', async () => {
    openWindow();
    const ext = extension(undefined, { type: 'error', v: 1, code: 'wrong-account' });
    render(<PublishWindow channelFor={ext.channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    expect((await screen.findByTestId('lens-error')).textContent).toBe(
      'This flag was started under another Geo account. Sign in to that account to publish it.'
    );
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it.each([
    ['refuses', { type: 'error', v: 1, code: 'expired' }],
    ['answers with anything but bound', { type: 'ok', v: 1 }],
  ])('publishes nothing when the extension %s the account', async (_, accountReply) => {
    openWindow();
    render(<PublishWindow channelFor={extension(undefined, accountReply).channelFor} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByTestId('lens-error');
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('after an attempt, a cancel says Geo Lens will check, and tells the extension', async () => {
    openWindow();
    const ext = extension();
    mocks.publish.mockImplementationOnce(async (_draft, { onAttempt }: { onAttempt: () => void }) => {
      onAttempt();
      throw new Error('timed out');
    });
    render(<PublishWindow channelFor={ext.channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByTestId('lens-error');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((await screen.findByTestId('lens-cancelled')).textContent).toBe(
      'Closed. Geo Lens will check whether it was published.'
    );
    expect(ext.sent).toContainEqual({ type: 'cancelled', v: 1, nonce: NONCE, attempted: true });
  });

  it('remembers an attempt across a reload, so a later cancel still says it was attempted', async () => {
    openWindow();
    const ext = extension();
    // The write starts and never settles: the window reloads while it is pending.
    mocks.publish.mockImplementationOnce((_draft, { onAttempt }: { onAttempt: () => void }) => {
      onAttempt();
      return new Promise(() => {});
    });
    render(<PublishWindow channelFor={ext.channelFor} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(mocks.publish).toHaveBeenCalled());
    cleanup();

    render(<PublishWindow channelFor={ext.channelFor} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect((await screen.findByTestId('lens-cancelled')).textContent).toBe(
      'Closed. Geo Lens will check whether it was published.'
    );
    expect(ext.sent).toContainEqual({ type: 'cancelled', v: 1, nonce: NONCE, attempted: true });
    expect(window.sessionStorage.length).toBe(0);
  });

  it('goes back to review when the signer changes while waiting for the space, and publishes nothing', async () => {
    mocks.space = { personalSpaceId: null, isRegistered: false };
    mocks.pending = { isPending: true, topicId: null };
    openWindow();
    const ext = extension();
    const { rerender } = render(<PublishWindow channelFor={ext.channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByText(/Setting up your personal space/);

    mocks.address = '0xdef';
    rerender(<PublishWindow channelFor={ext.channelFor} />);
    mocks.space = { personalSpaceId: SPACE, isRegistered: true };
    mocks.pending = { isPending: false, topicId: null };
    rerender(<PublishWindow channelFor={ext.channelFor} />);

    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(false)
    );
    expect(types(ext.sent)).toEqual(['hello']);
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('goes back to review when the write finds another signer, and publishes nothing', async () => {
    openWindow();
    const ext = extension();
    const { FlagSignerChangedError } = await import('~/core/lens/use-publish-flag');
    mocks.publish.mockRejectedValueOnce(new FlagSignerChangedError());
    render(<PublishWindow channelFor={ext.channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(false)
    );
    expect(screen.queryByTestId('lens-error')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(ext.sent).toContainEqual({ type: 'cancelled', v: 1, nonce: NONCE, attempted: false });
  });

  it('asks a signed-out reader to sign in, without publishing', async () => {
    mocks.privy = { ready: true, authenticated: false };
    openWindow();
    render(<PublishWindow channelFor={extension().channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Sign in to publish' }));
    expect(mocks.signIn).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
  });

  it('holds a press until a new reader’s personal space is ready', async () => {
    mocks.space = { personalSpaceId: null, isRegistered: false };
    mocks.pending = { isPending: true, topicId: null };
    mocks.publish.mockResolvedValue({
      id: testDraft().flagId,
      spaceId: SPACE,
      replyTo: { entityId: 'e', spaceId: 's' },
    });
    openWindow();
    const { rerender } = render(<PublishWindow channelFor={extension().channelFor} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Publish' }));
    await screen.findByText(/Setting up your personal space/);
    expect(mocks.publish).not.toHaveBeenCalled();

    mocks.space = { personalSpaceId: SPACE, isRegistered: true };
    await act(async () => rerender(<PublishWindow channelFor={extension().channelFor} />));
    await screen.findByTestId('lens-published');
    expect(mocks.publish).toHaveBeenCalledWith(
      testDraft(),
      expect.objectContaining({ signer: '0xabc', spaceId: SPACE })
    );
  });

  it('shows the claim as the graph names it', async () => {
    openWindow();
    mocks.checkClaim.mockResolvedValue({ kind: 'ok', claim: CLAIM });
    render(
      <PublishWindow channelFor={extension({ type: 'draft', v: 1, draft: testWire({ claim: CLAIM }) }).channelFor} />
    );
    expect((await screen.findByTestId('lens-claim')).textContent).toBe(CLAIM.name);
    expect(mocks.checkClaim).toHaveBeenCalledWith(CLAIM);
  });

  it.each([
    ['missing', 'claim-missing'],
    ['wrong-space', 'claim-wrong-space'],
    ['unavailable', 'claim-unavailable'],
  ])('refuses a claim the graph calls %s, and shows no draft', async (kind, reason) => {
    openWindow();
    mocks.checkClaim.mockResolvedValue({ kind });
    render(
      <PublishWindow channelFor={extension({ type: 'draft', v: 1, draft: testWire({ claim: CLAIM }) }).channelFor} />
    );
    expect((await screen.findByTestId('lens-invalid')).getAttribute('data-reason')).toBe(reason);
    expect(screen.queryByTestId('lens-note')).toBeNull();
  });

  it.each(['missing', 'wrong-space', 'unavailable'])(
    'tells the extension it is over when the claim is %s',
    async kind => {
      openWindow();
      mocks.checkClaim.mockResolvedValue({ kind });
      const ext = extension({ type: 'draft', v: 1, draft: testWire({ claim: CLAIM }) });
      render(<PublishWindow channelFor={ext.channelFor} />);
      await screen.findByTestId('lens-invalid');
      await waitFor(() =>
        expect(ext.sent).toContainEqual({
          type: 'cancelled',
          v: 1,
          nonce: NONCE,
          attempted: false,
          reason: `claim-${kind}`,
        })
      );
    }
  );

  it('checks nothing for a flag without a claim', async () => {
    openWindow();
    render(<PublishWindow channelFor={extension().channelFor} />);
    await screen.findByTestId('lens-note');
    expect(mocks.checkClaim).not.toHaveBeenCalled();
  });

  it.each([
    ['no handoff', '', undefined, 'missing'],
    ['an extension not on the list', `#n=${NONCE}&x=ponmlkjihgfedcbaponmlkjihgfedcba`, undefined, 'unknown-extension'],
    ['a refusal', `#n=${NONCE}&x=${EXT}`, { type: 'error', v: 1, code: 'used' }, 'refused'],
    ['a draft it cannot read', `#n=${NONCE}&x=${EXT}`, { type: 'draft', v: 1, draft: { v: 1 } }, 'malformed'],
  ])('explains %s and shows no draft', async (_, hash, reply, reason) => {
    openWindow(hash);
    const { sent, channelFor: extChannelFor } = extension(reply);
    const channelFor = vi.fn(extChannelFor);
    render(<PublishWindow channelFor={channelFor} />);
    expect((await screen.findByTestId('lens-invalid')).getAttribute('data-reason')).toBe(reason);
    expect(screen.queryByTestId('lens-note')).toBeNull();
    // No message ever goes to an extension that isn't on the list, or without a handoff.
    if (reason === 'missing' || reason === 'unknown-extension') expect(channelFor).not.toHaveBeenCalled();
    // A delivered draft the window can't read ends the handoff; a refusal had nothing delivered.
    const ended = { type: 'cancelled', v: 1, nonce: NONCE, attempted: false, reason: 'malformed' };
    if (reason === 'malformed') await waitFor(() => expect(sent).toContainEqual(ended));
    else expect(sent.filter(m => m.type === 'cancelled')).toEqual([]);
  });

  it('explains when no extension answers', async () => {
    openWindow();
    const unreachable = () => async () => {
      throw new Error('no receiver');
    };
    render(<PublishWindow channelFor={unreachable} />);
    expect((await screen.findByTestId('lens-invalid')).getAttribute('data-reason')).toBe('unreachable');
  });
});
