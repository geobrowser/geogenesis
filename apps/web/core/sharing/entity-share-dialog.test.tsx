import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as React from 'react';

import configs from 'twitter-text/dist/esm/configs';
import parseTweet from 'twitter-text/dist/esm/parseTweet';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntityShareDialog } from './entity-share-dialog';
import { parseShareLink } from './share-link';

const mocks = vi.hoisted(() => ({
  operations: [] as Array<{ args: unknown[]; succeeded: ReturnType<typeof vi.fn>; failed: ReturnType<typeof vi.fn> }>,
}));

vi.mock('~/core/analytics-operations', () => ({
  observeOperation: (...args: unknown[]) => {
    const operation = { args, succeeded: vi.fn(), failed: vi.fn() };
    mocks.operations.push(operation);
    return operation;
  },
  snapshotAnalyticsRevision: () => () => true,
}));

const CLAIM = '3689bd216406451a9e506e85d1e397d7';
const SPACE = 'c9f267dcb0d270718c2a3c45a64afd32';
const TITLE = 'Remote work makes teams less productive.';

function open(props: Partial<React.ComponentProps<typeof EntityShareDialog>> = {}) {
  return render(
    <EntityShareDialog
      open
      onOpenChange={vi.fn()}
      kind="claim"
      entityId={CLAIM}
      spaceId={SPACE}
      title={TITLE}
      openerRef={React.createRef<HTMLElement>()}
      {...props}
    />
  );
}

let writeText: ReturnType<typeof vi.fn>;
let windowOpen: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mocks.operations = [];
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  windowOpen = vi.fn();
  vi.stubGlobal('open', windowOpen);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('EntityShareDialog (GEO-3968)', () => {
  it("copies the claim page's short share link", async () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const url = new URL(writeText.mock.calls[0][0]);
    expect(url.pathname).toBe(`/space/${SPACE}/${CLAIM}`);
    // The short code alone — no long utm_* tags — and it reads back as this claim, copied.
    expect([...url.searchParams.keys()]).toEqual(['si']);
    expect(parseShareLink(url)).toMatchObject({
      share_content_type: 'claim',
      share_content_id: CLAIM,
      method: 'copy_link',
    });
    expect(mocks.operations[0].args.slice(0, 3)).toEqual(['share', 'claim', CLAIM]);
    await waitFor(() => expect(mocks.operations[0].succeeded).toHaveBeenCalledWith({ method: 'copy_link' }));
  });

  it('reports a failed copy', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(mocks.operations[0].failed).toHaveBeenCalledWith('unavailable'));
  });

  it('hands X the claim as the text and its own short link', () => {
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Share on X' }));

    const intent = new URL(windowOpen.mock.calls[0][0]);
    expect(intent.origin + intent.pathname).toBe('https://twitter.com/intent/tweet');
    expect(intent.searchParams.get('text')).toBe(TITLE);
    expect(parseShareLink(intent.searchParams.get('url')!)).toMatchObject({ share_content_type: 'claim', method: 'x' });
  });

  it('shares a topic as a topic', () => {
    open({ kind: 'topic' });
    fireEvent.click(screen.getByRole('button', { name: 'Share on Reddit' }));

    const submit = new URL(windowOpen.mock.calls[0][0]);
    expect(submit.searchParams.get('title')).toBe(TITLE);
    expect(parseShareLink(submit.searchParams.get('url')!)).toMatchObject({
      share_content_type: 'topic',
      method: 'reddit',
    });
    expect(mocks.operations[0].args.slice(0, 3)).toEqual(['share', 'topic', CLAIM]);
  });

  it('shortens a long claim on whole characters, so an emoji on the cut cannot break the link', () => {
    // 298 letters, then an emoji whose two UTF-16 halves sit at 298 and 299, around Reddit's cut.
    const title = `${'a'.repeat(298)}\u{1F600} and more`;
    open({ title });
    fireEvent.click(screen.getByRole('button', { name: 'Share on Reddit' }));

    const submitted = new URL(windowOpen.mock.calls[0][0]).searchParams.get('title')!;
    expect(submitted).toBe(`${'a'.repeat(298)}…`);
    expect(submitted.length).toBeLessThanOrEqual(300);
  });

  it("fits a long claim in X's limit without the debate's tagline", () => {
    const title = `${'Remote work is better for everyone 遠隔勤務 '.repeat(12)}\u{1F600}`;
    open({ title });
    fireEvent.click(screen.getByRole('button', { name: 'Share on X' }));

    const text = new URL(windowOpen.mock.calls[0][0]).searchParams.get('text')!;
    expect(text.endsWith('…')).toBe(true);
    expect(text).not.toContain('. ');
    expect(parseTweet(text).weightedLength + configs.defaults.transformedURLLength + 1).toBeLessThanOrEqual(
      configs.defaults.maxWeightedTweetLength
    );
  });

  it("offers the device's own share sheet only on touch devices that have one", () => {
    const { unmount } = open();
    expect(screen.queryByRole('button', { name: 'Share this claim another way' })).toBeNull();
    unmount();

    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Share this claim another way' }));
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ title: TITLE }));
    expect(parseShareLink(share.mock.calls[0][0].url)).toMatchObject({ method: 'native_share' });
    Reflect.deleteProperty(navigator, 'share');
  });
});
