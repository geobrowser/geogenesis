import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import * as React from 'react';

import { parseTweet } from 'twitter-text';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Debate, DebateMediaResponse } from '~/core/debates/api';
import { parseShareLink } from '~/core/sharing/share-link';

import { useSocialVideoCaptionChoice } from '../social-video-caption-choice';
import { DebateShareDialog } from './share-dialog';

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  download: vi.fn(),
  retry: vi.fn(),
  status: 'ready',
  artifacts: [{ kind: 'social_video' }] as { kind: string }[],
  momentExport: undefined as { status: string; moment_count: number; reduced_clips: number } | null | undefined,
  mediaRefetch: vi.fn(),
  mediaOptions: vi.fn(),
  requestMomentExport: vi.fn(),
  progressPercent: null as number | null,
  /** Overrides `status` per call, to model the real hook letting a file go once it is disabled. */
  statusFor: null as null | ((options: { enabled: boolean; variant?: string }) => string),
  prepared: vi.fn(),
  canShareVideo: false,
  coarsePointer: true,
  handoff: vi.fn(),
  windowOpen: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('~/core/analytics', () => ({ capture: mocks.capture, analyticsContextRevision: () => 0 }));
vi.mock('~/core/debates/hooks', () => ({
  useDebateMedia: (_debateId: string, _enabled: boolean, options?: { pollMomentExport?: boolean }) => {
    mocks.mediaOptions(options);
    return {
      data:
        mocks.momentExport === undefined
          ? { artifacts: mocks.artifacts }
          : { artifacts: mocks.artifacts, moment_export: mocks.momentExport },
      refetch: mocks.mediaRefetch,
    };
  },
  useRequestDebateMomentExport: () => ({ requestIfUnavailable: mocks.requestMomentExport }),
}));
vi.mock('~/core/hooks/use-toast', () => ({ useToast: () => [null, mocks.toast] }));
vi.mock('../social-video-share', async importOriginal => ({
  ...(await importOriginal<typeof import('../social-video-share')>()),
  downloadPreparedVideo: mocks.download,
  handoffPreparedSocialVideo: mocks.handoff,
  usePreparedSocialVideo: (_debateId: string, options: { enabled: boolean; variant?: string }) => {
    mocks.prepared(options);
    const variant = options.variant ?? 'captioned';
    const png = variant === 'moments_cover';
    return {
      status: mocks.statusFor?.(options) ?? mocks.status,
      downloadUrl: `blob:${variant}`,
      file: new File([], `${variant}.${png ? 'png' : 'mp4'}`, { type: png ? 'image/png' : 'video/mp4' }),
      progressPercent: mocks.progressPercent,
      error: null,
      retry: mocks.retry,
    };
  },
}));
const debate = { id: 'debate', claim: { claim: 'Private claim text' } } as Debate;
const cases = [
  ['Share on Reddit', 'reddit'],
  ['Share on X', 'x'],
  ['Share on LinkedIn', 'linkedin'],
  ['Download debate video', 'download'],
] as const;
/** The download hands off from the caption step, after the Download tile opens it. */
function press(label: string) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  if (label === 'Download debate video') fireEvent.click(screen.getByRole('button', { name: 'With captions' }));
}
const completed = () => mocks.capture.mock.calls.filter(([event]) => event === 'action_completed');
function mount(data = debate, spaceId = 'space') {
  return render(
    <DebateShareDialog
      open
      onOpenChange={vi.fn()}
      debate={data}
      spaceId={spaceId}
      openerRef={React.createRef<HTMLButtonElement>()}
    />
  );
}
beforeEach(() => {
  mocks.status = 'ready';
  mocks.artifacts = [{ kind: 'social_video' }];
  mocks.momentExport = undefined;
  mocks.progressPercent = null;
  mocks.statusFor = null;
  mocks.mediaRefetch.mockReset();
  mocks.mediaOptions.mockReset();
  mocks.requestMomentExport.mockReset();
  mocks.canShareVideo = false;
  mocks.handoff.mockReset().mockResolvedValue('native_share');
  vi.stubGlobal('open', mocks.windowOpen);
  mocks.windowOpen.mockReset();
  mocks.toast.mockReset();
  // jsdom has no Web Share API; the dialog probes it for real, so give it one to answer.
  Object.defineProperty(navigator, 'share', { configurable: true, value: vi.fn() });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => mocks.canShareVideo });
  mocks.coarsePointer = true;
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({ matches: query.includes('coarse') ? mocks.coarsePointer : false }) as MediaQueryList
  );
});
afterEach(() => {
  delete (navigator as { share?: unknown }).share;
  delete (navigator as { canShare?: unknown }).canShare;
  delete window.lytics;
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  mocks.capture.mockReset();
  mocks.download.mockReset();
  mocks.retry.mockReset();
  mocks.prepared.mockReset();
});

it.each(cases.filter(([, method]) => method !== 'download'))(
  'records %s failures around the actual handoff',
  (label, method) => {
    const error = new Error('handoff failed');
    const handoff = () => {
      throw error;
    };
    vi.spyOn(window, 'open').mockImplementation(handoff);
    mocks.download.mockImplementation(handoff);
    const reported: unknown[] = [];
    const onError = (event: ErrorEvent) => {
      reported.push(event.error);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    try {
      mount();
      press(label);
      expect(reported).toContain(error); // preserve the original thrown-handler behavior
      expect(completed()).toHaveLength(1);
      expect(completed()[0][1]).toMatchObject({ outcome: 'failed', failure_code: 'unavailable', target_id: 'debate' });
      expect(mocks.capture).not.toHaveBeenCalledWith('debate_share_action', expect.objectContaining({ method }));
    } finally {
      window.removeEventListener('error', onError);
    }
  }
);

it('records a failed download and keeps the error inside the sheet', () => {
  mocks.download.mockImplementation(() => {
    throw new Error('download failed');
  });
  mount();
  press('Download debate video');
  expect(completed()).toHaveLength(1);
  expect(completed()[0][1]).toMatchObject({ outcome: 'failed', failure_code: 'unavailable', target_id: 'debate' });
  expect(mocks.capture).not.toHaveBeenCalledWith(
    'debate_share_action',
    expect.objectContaining({ method: 'download' })
  );
});

it.each(cases)('records %s only after the synchronous handoff returns', (label, method) => {
  let outcomesAtHandoff = -1;
  const handoff = () => {
    outcomesAtHandoff = completed().length;
    return null;
  };
  const open = vi.spyOn(window, 'open').mockImplementation(handoff);
  mocks.download.mockImplementation(handoff);
  mount();
  press(label);
  expect(method === 'download' ? mocks.download : open).toHaveBeenCalledTimes(1);
  expect(outcomesAtHandoff).toBe(0);
  expect(completed()).toHaveLength(1);
  expect(completed()[0][1]).toMatchObject({
    outcome: method === 'download' ? 'succeeded' : 'unknown',
    overlay: 'modal',
  });
  expect(JSON.stringify(completed())).not.toContain('Private claim text');
});

it('retries preparation without claiming a completed download', () => {
  mocks.status = 'error';
  mount();
  press('Download debate video');
  expect(mocks.retry).toHaveBeenCalledTimes(1);
  expect(completed()).toHaveLength(0);
  expect(mocks.download).not.toHaveBeenCalled();
});

it('asks about captions before saving anything, and Back saves nothing', () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Download debate video' }));
  expect(screen.getByRole('heading', { name: 'Download video' })).toBeTruthy();
  expect(mocks.download).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: 'Back to share options' }));
  expect(screen.getByRole('button', { name: 'Share on Reddit' })).toBeTruthy();
  expect(mocks.download).not.toHaveBeenCalled();
  expect(completed()).toHaveLength(0);
});

it('downloads the captioned video and records that it had captions', () => {
  mount();
  press('Download debate video');
  expect(mocks.download).toHaveBeenCalledWith('blob:captioned', 'captioned.mp4');
  expect(mocks.capture).toHaveBeenCalledWith('debate_share_action', expect.objectContaining({ captions: true }));
});

it('fetches the clean video only once chosen and downloads it when ready', () => {
  mocks.artifacts = [{ kind: 'social_video' }, { kind: 'social_video_uncaptioned' }];
  mount();
  // Opening the sheet prepares only the captioned file.
  expect(mocks.prepared).toHaveBeenCalledWith(expect.objectContaining({ variant: 'uncaptioned', enabled: false }));
  expect(mocks.prepared).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'uncaptioned', enabled: true }));

  fireEvent.click(screen.getByRole('button', { name: 'Download debate video' }));
  fireEvent.click(screen.getByRole('button', { name: 'Without captions' }));
  expect(mocks.prepared).toHaveBeenCalledWith(expect.objectContaining({ variant: 'uncaptioned', enabled: true }));
  expect(mocks.download).toHaveBeenCalledWith('blob:uncaptioned', 'uncaptioned.mp4');
  expect(mocks.capture).toHaveBeenCalledWith('debate_share_action', expect.objectContaining({ captions: false }));
});

it('marks the clean video unavailable for a debate rendered before it existed', () => {
  mount();
  fireEvent.click(screen.getByRole('button', { name: 'Download debate video' }));
  const clean = screen.getByRole<HTMLButtonElement>('button', { name: /Without captions/ });
  expect(clean.disabled).toBe(true);
  expect(screen.getByText('Not available for this debate')).toBeTruthy();
  fireEvent.click(clean);
  expect(mocks.prepared).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'uncaptioned', enabled: true }));
  expect(mocks.download).not.toHaveBeenCalled();
});

describe('moment files (GEO-3925)', () => {
  const MOMENT_ARTIFACTS = [
    { kind: 'social_video' },
    { kind: 'social_video_uncaptioned' },
    { kind: 'moments_video_vertical' },
    { kind: 'moments_video_portrait' },
    { kind: 'moments_cover' },
  ];
  const ready = (reduced_clips = 0) => {
    mocks.artifacts = MOMENT_ARTIFACTS;
    mocks.momentExport = { status: 'ready', moment_count: 5, reduced_clips };
  };
  const openStep = () => fireEvent.click(screen.getByRole('button', { name: /debate video/ }));
  const row = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(`^${name}`) });

  it.each([
    ['an older server', undefined],
    ['a debate without moment files', null],
  ] as const)('looks exactly as before GEO-3925 for %s', (_case, momentExport) => {
    mocks.artifacts = MOMENT_ARTIFACTS;
    mocks.momentExport = momentExport;
    mount();
    openStep();
    expect(screen.getByRole('heading', { name: 'Download video' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Captions' })).toBeTruthy();
    expect(screen.queryByText('Full debate')).toBeNull();
    expect(screen.queryByText('Moments')).toBeNull();
    for (const name of ['9:16 video', '4:5 video', 'Cover image']) {
      expect(screen.queryByRole('button', { name: new RegExp(name) })).toBeNull();
    }
    expect(mocks.prepared).not.toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, variant: 'moments_9x16' })
    );
  });

  it('groups the full debate and the moment files under their headings', () => {
    ready();
    mount();
    openStep();
    const full = screen.getByRole('group', { name: 'Full debate' });
    const moments = screen.getByRole('group', { name: 'Moments' });
    expect(within(full).getByText('Full debate')).toBeTruthy();
    expect(
      within(full)
        .getAllByRole('button')
        .map(button => button.textContent)
    ).toEqual(['With captions', 'Without captions']);
    expect(
      within(moments)
        .getAllByRole('button')
        .map(button => button.textContent)
    ).toEqual(['9:16 video', '4:5 video', 'Cover image']);
    expect(row('9:16 video')).toHaveAttribute('data-geo-analytics-label', 'Debate download Moments 9:16 video');
    expect(row('9:16 video')).toHaveAttribute('data-geo-analytics-intent', 'debate_share_action');
    expect(screen.queryByText('Some clips are lower quality.')).toBeNull();
    // Opening the step asks the server again, so a reel edited since the sheet loaded is seen.
    expect(mocks.mediaRefetch).toHaveBeenCalledTimes(1);
  });

  it('says the moment files are not available for a debate that has none yet', () => {
    mocks.momentExport = { status: 'unavailable', moment_count: 5, reduced_clips: 0 };
    mount();
    openStep();
    for (const name of ['9:16 video', '4:5 video', 'Cover image']) {
      expect(row(name).disabled).toBe(true);
      expect(row(name).textContent).toBe(`${name}Not available for this debate`);
    }
    fireEvent.click(row('Cover image'));
    expect(mocks.prepared).not.toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, variant: 'moments_cover' })
    );
  });

  it('says the moment files are being made while the server makes them', () => {
    // A stale cut is left out of `artifacts` until the new one is ready.
    mocks.momentExport = { status: 'preparing', moment_count: 5, reduced_clips: 0 };
    mount();
    openStep();
    for (const name of ['9:16 video', '4:5 video', 'Cover image']) {
      expect(row(name).disabled).toBe(true);
      expect(row(name).textContent).toBe(`${name}Being made. Usually ready in about 5 minutes.`);
    }
    expect(row('Without captions').textContent).toBe('Without captionsNot available for this debate');
  });

  it('notes lower-quality clips only when some were reduced', () => {
    ready(2);
    mount();
    openStep();
    const moments = screen.getByRole('group', { name: 'Moments' });
    expect(within(moments).getByText('Some clips are lower quality.')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Full debate' })).queryByText(/lower quality/)).toBeNull();
  });

  it.each([
    ['9:16 video', 'moments_9x16', 'mp4'],
    ['4:5 video', 'moments_4x5', 'mp4'],
    ['Cover image', 'moments_cover', 'png'],
  ] as const)('fetches the %s only once chosen and downloads it counted by file', (name, variant, extension) => {
    ready();
    mount();
    expect(mocks.prepared).not.toHaveBeenCalledWith(expect.objectContaining({ enabled: true, variant }));
    openStep();
    fireEvent.click(row(name));
    expect(mocks.prepared).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, variant }));
    expect(mocks.download).toHaveBeenCalledWith(`blob:${variant}`, `${variant}.${extension}`);
    const [, properties] = mocks.capture.mock.calls.find(([event]) => event === 'debate_share_action')!;
    expect(properties).toMatchObject({ method: 'download', file: variant });
    expect(properties).not.toHaveProperty('captions');
  });

  it('shows the download progress while a moment file is fetched', () => {
    ready();
    mocks.status = 'preparing';
    mocks.progressPercent = 42;
    mount();
    openStep();
    fireEvent.click(row('4:5 video'));
    expect(row('4:5 video').textContent).toBe('4:5 videoPreparing… 42%');
    expect(row('4:5 video')).toHaveAttribute('aria-busy', 'true');
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it.each([
    ['9:16 video', 'Could not prepare the video. Tap to retry.'],
    ['Cover image', 'Could not prepare the image. Tap to retry.'],
  ])('offers a retry when the %s could not be prepared', (name, hint) => {
    ready();
    mocks.status = 'error';
    mount();
    openStep();
    fireEvent.click(row(name));
    expect(row(name).textContent).toBe(`${name}${hint}`);
    fireEvent.click(row(name));
    expect(mocks.retry).toHaveBeenCalledTimes(1);
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('asks for another tap on a phone once the moment file is ready', () => {
    ready();
    mocks.canShareVideo = true;
    mocks.status = 'preparing';
    const view = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Share debate video' }));
    expect(screen.getByRole('heading', { name: 'Share video' })).toBeTruthy();
    fireEvent.click(row('9:16 video'));

    mocks.status = 'ready';
    view.rerender(
      <DebateShareDialog
        open
        onOpenChange={vi.fn()}
        debate={debate}
        spaceId="space"
        openerRef={React.createRef<HTMLButtonElement>()}
      />
    );
    expect(row('9:16 video').textContent).toBe('9:16 videoReady. Tap to share.');
    expect(mocks.handoff).not.toHaveBeenCalled();
  });

  it('hands the cover image to the share sheet as a PNG and counts it by file', async () => {
    ready();
    mocks.canShareVideo = true;
    mount(realDebate);
    fireEvent.click(screen.getByRole('button', { name: 'Share debate video' }));
    fireEvent.click(row('Cover image'));
    // The file is fetched on the first tap; the share sheet needs a second one.
    fireEvent.click(row('Cover image'));
    await waitFor(() => expect(mocks.handoff).toHaveBeenCalledTimes(1));

    const shared = mocks.handoff.mock.calls[0][0];
    expect(shared).toMatchObject({ variant: 'moments_cover', file: { name: 'moments_cover.png', type: 'image/png' } });
    await waitFor(() =>
      expect(mocks.capture).toHaveBeenCalledWith(
        'debate_share_action',
        expect.objectContaining({ method: 'native_share', file: 'moments_cover' })
      )
    );
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('forgets a chosen moment file the server drops, so its return needs a new tap', () => {
    const dialog = () => (
      <DebateShareDialog
        open
        onOpenChange={vi.fn()}
        debate={debate}
        spaceId="space"
        openerRef={React.createRef<HTMLButtonElement>()}
      />
    );
    ready();
    mocks.status = 'preparing';
    const view = render(dialog());
    openStep();
    fireEvent.click(row('9:16 video'));
    // The reel changed: the fresh response drops the stale file and says it is being made.
    mocks.artifacts = MOMENT_ARTIFACTS.filter(artifact => !artifact.kind.startsWith('moments_'));
    mocks.momentExport = { status: 'preparing', moment_count: 5, reduced_clips: 0 };
    view.rerender(dialog());
    expect(row('9:16 video').textContent).toBe('9:16 videoBeing made. Usually ready in about 5 minutes.');
    // Minutes later the new cut is listed, and its fetch would finish at once.
    ready();
    mocks.status = 'ready';
    mocks.prepared.mockClear();
    view.rerender(dialog());
    expect(mocks.prepared).not.toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, variant: 'moments_9x16' })
    );
    expect(mocks.download).not.toHaveBeenCalled();
    expect(row('9:16 video').textContent).toBe('9:16 video');
  });

  it('drops a downloaded moment file once it is re-made, so the next tap fetches the new cut', () => {
    const dialog = () => (
      <DebateShareDialog
        open
        onOpenChange={vi.fn()}
        debate={debate}
        spaceId="space"
        openerRef={React.createRef<HTMLButtonElement>()}
      />
    );
    ready();
    const view = render(dialog());
    openStep();
    fireEvent.click(row('9:16 video'));
    expect(mocks.download).toHaveBeenCalledWith('blob:moments_9x16', 'moments_9x16.mp4');
    // A signed-out viewer sees the new cut only on the next step open: the row keeps its kind and
    // id (the server upserts by kind), and only the reel it was cut from changes.
    mocks.artifacts = MOMENT_ARTIFACTS.map(artifact =>
      artifact.kind.startsWith('moments_') ? { ...artifact, metadata: { reel_key: 'next' } } : artifact
    );
    mocks.prepared.mockClear();
    view.rerender(dialog());
    // The file fetched for the old cut is let go, rather than kept to hand off on the next tap.
    const vertical = mocks.prepared.mock.calls.filter(([options]) => options.variant === 'moments_9x16');
    expect(vertical.at(-1)?.[0]).toMatchObject({ enabled: false });
    mocks.prepared.mockClear();
    openStep();
    fireEvent.click(row('9:16 video'));
    expect(mocks.prepared).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, variant: 'moments_9x16' }));
  });

  it('keeps preparing a chosen moment file when the listing catches up with a newer cut', () => {
    const dialog = () => (
      <DebateShareDialog
        open
        onOpenChange={vi.fn()}
        debate={debate}
        spaceId="space"
        openerRef={React.createRef<HTMLButtonElement>()}
      />
    );
    ready();
    mocks.status = 'preparing';
    const view = render(dialog());
    openStep();
    // Tapped before the step-open refetch returned: the server already serves a newer cut.
    fireEvent.click(row('9:16 video'));
    mocks.artifacts = MOMENT_ARTIFACTS.map(artifact =>
      artifact.kind.startsWith('moments_') ? { ...artifact, metadata: { reel_key: 'next' } } : artifact
    );
    mocks.prepared.mockClear();
    view.rerender(dialog());
    // The old fetch is let go, and the new cut is fetched for the same tap.
    const vertical = mocks.prepared.mock.calls.filter(([options]) => options.variant === 'moments_9x16');
    expect(vertical.map(([options]) => options.enabled)).toContain(false);
    expect(vertical.at(-1)?.[0]).toMatchObject({ enabled: true });
    expect(row('9:16 video').textContent).toBe('9:16 videoPreparing…');
    mocks.status = 'ready';
    view.rerender(dialog());
    expect(mocks.download).toHaveBeenCalledWith('blob:moments_9x16', 'moments_9x16.mp4');
  });

  const sheet = (data: Debate = debate) => (
    <DebateShareDialog
      open
      onOpenChange={vi.fn()}
      debate={data}
      spaceId="space"
      openerRef={React.createRef<HTMLButtonElement>()}
    />
  );
  /** Each debate's moment files are their own artifacts, so their versions differ. */
  const listedFor = (suffix: string) =>
    MOMENT_ARTIFACTS.map(artifact => ({ ...artifact, id: `${artifact.kind}-${suffix}` }));

  it('fetches nothing for another debate until its moment file is tapped', () => {
    ready();
    mocks.artifacts = listedFor('a');
    mocks.status = 'preparing';
    const view = render(sheet());
    openStep();
    fireEvent.click(row('9:16 video'));
    // The surface moves to another debate whose media is already cached, with the row still waiting.
    mocks.artifacts = listedFor('b');
    mocks.prepared.mockClear();
    view.rerender(sheet({ ...debate, id: 'other-debate' }));
    expect(mocks.prepared).not.toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, variant: 'moments_9x16' })
    );
    expect(row('9:16 video').textContent).toBe('9:16 video');
    mocks.status = 'ready';
    view.rerender(sheet({ ...debate, id: 'other-debate' }));
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('asks the server again for every moment file that answers 404', () => {
    ready();
    mocks.status = 'preparing';
    const view = render(sheet());
    openStep();
    expect(mocks.mediaRefetch).toHaveBeenCalledTimes(1);
    const answer404 = (variant: string) =>
      act(() => {
        const latest = mocks.prepared.mock.calls.filter(([options]) => options.variant === variant).at(-1);
        latest?.[0].onMissing?.();
      });
    fireEvent.click(row('9:16 video'));
    answer404('moments_9x16');
    view.rerender(sheet());
    expect(mocks.mediaRefetch).toHaveBeenCalledTimes(2);
    // The fresh listing still offers both files; the next one tapped is gone too.
    fireEvent.click(row('4:5 video'));
    answer404('moments_4x5');
    view.rerender(sheet());
    expect(mocks.mediaRefetch).toHaveBeenCalledTimes(3);
  });

  it('hands off a followed moment file again on a second tap without fetching it again', () => {
    ready();
    mocks.status = 'preparing';
    const view = render(sheet());
    openStep();
    fireEvent.click(row('9:16 video'));
    mocks.artifacts = MOMENT_ARTIFACTS.map(artifact =>
      artifact.kind.startsWith('moments_') ? { ...artifact, metadata: { reel_key: 'next' } } : artifact
    );
    view.rerender(sheet());
    // From here on the file fetched for the new cut is kept: the hook is never disabled.
    mocks.prepared.mockClear();
    mocks.status = 'ready';
    view.rerender(sheet());
    expect(mocks.download).toHaveBeenCalledTimes(1);

    openStep();
    fireEvent.click(row('9:16 video'));
    expect(mocks.download).toHaveBeenCalledTimes(2);
    const vertical = mocks.prepared.mock.calls.filter(([options]) => options.variant === 'moments_9x16');
    expect(vertical.every(([options]) => options.enabled)).toBe(true);
  });

  it('never offers a phone a ready file for a cut the listing has moved past', () => {
    ready();
    mocks.canShareVideo = true;
    mocks.status = 'preparing';
    const statuses: (string | undefined)[] = [];
    const Probe = ({ media }: { media: DebateMediaResponse }) => {
      const choice = useSocialVideoCaptionChoice({
        debateId: 'debate',
        media,
        enabled: true,
        includePreview: false,
        handoff: mocks.handoff,
        canHandoffWithoutGesture: () => false,
      });
      statuses.push(choice.moments?.options[0].status);
      return <button onClick={() => choice.choose('moments_9x16')}>choose</button>;
    };
    const listing = (reel_key: string) =>
      ({
        artifacts: MOMENT_ARTIFACTS.map(artifact => ({ ...artifact, metadata: { reel_key } })),
        moment_export: mocks.momentExport,
      }) as unknown as DebateMediaResponse;
    const view = render(<Probe media={listing('first')} />);
    fireEvent.click(screen.getByRole('button', { name: 'choose' }));
    mocks.status = 'ready';
    view.rerender(<Probe media={listing('first')} />);
    expect(statuses.at(-1)).toBe('awaiting_tap');

    // The real hook still holds the old file in the render that sees the new cut, and lets it go
    // once it is disabled.
    let letGo = false;
    mocks.statusFor = options => {
      if (options.variant !== 'moments_9x16') return 'ready';
      const status = letGo ? 'preparing' : 'ready';
      if (!options.enabled) letGo = true;
      return status;
    };
    statuses.length = 0;
    view.rerender(<Probe media={listing('next')} />);
    expect(statuses).not.toContain('awaiting_tap');
    expect(statuses.at(-1)).toBe('preparing');
    mocks.statusFor = null;
    view.rerender(<Probe media={listing('next')} />);
    expect(statuses.at(-1)).toBe('awaiting_tap');
    expect(mocks.handoff).not.toHaveBeenCalled();
  });

  it('never downloads the old cut when it finishes in the render that sees a newer one', () => {
    ready();
    mocks.status = 'preparing';
    const Probe = ({ media }: { media: DebateMediaResponse }) => {
      const choice = useSocialVideoCaptionChoice({
        debateId: 'debate',
        media,
        enabled: true,
        includePreview: false,
        handoff: mocks.handoff,
        canHandoffWithoutGesture: () => true,
      });
      return <button onClick={() => choice.choose('moments_9x16')}>choose</button>;
    };
    const listing = (reel_key: string) =>
      ({
        artifacts: MOMENT_ARTIFACTS.map(artifact => ({ ...artifact, metadata: { reel_key } })),
        moment_export: mocks.momentExport,
      }) as unknown as DebateMediaResponse;
    const view = render(<Probe media={listing('first')} />);
    fireEvent.click(screen.getByRole('button', { name: 'choose' }));

    // The old cut's last chunk and the listing of the new cut land in one render. The real hook
    // still holds the old file there, and lets it go once it is disabled.
    let letGo = false;
    mocks.statusFor = options => {
      if (options.variant !== 'moments_9x16') return 'ready';
      if (!options.enabled) letGo = true;
      return letGo && options.enabled ? 'preparing' : 'ready';
    };
    view.rerender(<Probe media={listing('next')} />);
    expect(letGo).toBe(true);
    expect(mocks.handoff).not.toHaveBeenCalled();

    // The file fetched for the new cut is the one handed off.
    mocks.statusFor = null;
    mocks.status = 'ready';
    view.rerender(<Probe media={listing('next')} />);
    expect(mocks.handoff).toHaveBeenCalledTimes(1);
    expect(mocks.handoff).toHaveBeenCalledWith(expect.anything(), 'moments_9x16');
  });

  it('downloads the cover image where the device cannot share it', () => {
    ready();
    mocks.canShareVideo = false;
    mount();
    openStep();
    fireEvent.click(row('Cover image'));
    expect(mocks.handoff).not.toHaveBeenCalled();
    expect(mocks.download).toHaveBeenCalledWith('blob:moments_cover', 'moments_cover.png');
  });
});

const realDebate = {
  ...debate,
  id: '11111111111141118111111111111111',
  participants: [{ profile_space_id: '22222222222242228222222222222222' }],
} as Debate;
const handoffs = () => mocks.capture.mock.calls.filter(([name]) => name === 'share_link_handoff');

it('preserves the LinkedIn caption allowance independently of the tracked destination length', () => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  const claim = 'A'.repeat(600);
  mount({ ...realDebate, claim: { ...realDebate.claim, claim } }, '33333333-3333-4333-8333-333333333333');
  fireEvent.click(screen.getByRole('button', { name: 'Share on LinkedIn' }));
  const text = new URL(open.mock.calls[0][0] as string).searchParams.get('text')!;
  const [caption, destination] = text.split('\n');
  expect(caption).toBe(`${claim}. Watch the debate on Geo!`);
  expect(parseShareLink(destination)).toMatchObject({ method: 'linkedin' });
  expect(handoffs()[0][1].share_id).toBe(parseShareLink(destination)!.share_id);
});

it.each([
  'Sharing knowledge helps people make better decisions together',
  'Sharing knowledge helps people make better decisions together. '.repeat(8),
])("budgets X composer text using X's fixed link weight for the tagged debates app link: %s", claim => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  mount({ ...realDebate, claim: { ...realDebate.claim, claim } }, '33333333-3333-4333-8333-333333333333');
  fireEvent.click(screen.getByRole('button', { name: 'Share on X' }));

  const composer = new URL(open.mock.calls[0][0] as string);
  const destination = new URL(composer.searchParams.get('url')!);
  const text = composer.searchParams.get('text')!;
  expect(destination.searchParams.has('si')).toBe(false);
  expect(parseShareLink(destination)).toMatchObject({ method: 'x', share_content_id: realDebate.id });
  expect(destination.href).toMatch(/^https:\/\/debates\.geobrowser\.io\/debate\//);
  expect(text).toContain('Sharing knowledge helps people make better decisions together');
  expect(text).toMatch(/\. Watch the debate on Geo!$/);
  expect(text.length + 1 + 23).toBeLessThanOrEqual(280);
  if (claim.length < 100) expect(text).toBe(`${claim}. Watch the debate on Geo!`);
  else expect(text).toContain('…');
  expect(handoffs()).toHaveLength(1);
  expect(handoffs()[0][1].share_id).toBe(parseShareLink(destination)!.share_id);
});

it.each([
  ['mixed scripts', `${'a'.repeat(120)}${'中'.repeat(100)}`],
  ['CJK', '中'.repeat(200)],
  ['surrogate pairs', '🚀'.repeat(180)],
  ['joined emoji', '👨‍👩‍👧‍👦'.repeat(80)],
  ['combining marks', 'cafe\u0301 '.repeat(65)],
  ['grapheme boundary', `${'a'.repeat(227)}${'कि'.repeat(40)}`],
  ['short multilingual text', `${'a'.repeat(120)}${'中'.repeat(30)}`],
  ['an embedded URL', `https://example.com/${'long-path/'.repeat(35)} ${'中'.repeat(100)}`],
])('keeps the X composer within its weighted limit for %s', (_label, claim) => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  mount({ ...realDebate, claim: { ...realDebate.claim, claim } }, '33333333-3333-4333-8333-333333333333');
  fireEvent.click(screen.getByRole('button', { name: 'Share on X' }));
  const composer = new URL(open.mock.calls[0][0] as string);
  const text = composer.searchParams.get('text')!;
  const destination = new URL(composer.searchParams.get('url')!);
  // The test origin is localhost; use the public origin for X's URL recognizer.
  const publicDestination = new URL(`${destination.pathname}${destination.search}`, 'https://geobrowser.io').href;
  expect(parseTweet(`${text}\n${publicDestination}`).weightedLength).toBeLessThanOrEqual(280);
  expect(text).toMatch(/\. Watch the debate on Geo!$/);
  const prefix = text.slice(0, -'. Watch the debate on Geo!'.length).replace(/…$/, '');
  const normalizedClaim = claim.trim().normalize('NFC');
  expect(normalizedClaim.startsWith(prefix)).toBe(true);
  const boundaries = [...new Intl.Segmenter().segment(normalizedClaim)].map(
    ({ index, segment }) => index + segment.length
  );
  expect(boundaries).toContain(prefix.length);
  if (parseTweet(`${normalizedClaim}. Watch the debate on Geo!\n${publicDestination}`).weightedLength <= 280) {
    expect(text).toBe(`${normalizedClaim}. Watch the debate on Geo!`);
  }
  if (['mixed scripts', 'CJK', 'surrogate pairs', 'grapheme boundary'].includes(_label)) {
    const next = [...new Intl.Segmenter().segment(normalizedClaim)].find(
      ({ index }) => index === prefix.length
    )!.segment;
    expect(
      parseTweet(`${prefix}${next}…. Watch the debate on Geo!\n${publicDestination}`).weightedLength
    ).toBeGreaterThan(280);
  }
  expect(handoffs()).toHaveLength(1);
  expect(handoffs()[0][1].share_id).toBe(parseShareLink(destination)!.share_id);
});

it.each([
  ['Reddit', 'a lone surrogate', 'Share on Reddit', 300, `${'a'.repeat(272)}😀${'b'.repeat(40)}`, '😀'],
  ['LinkedIn', 'a lone surrogate', 'Share on LinkedIn', 700, `${'a'.repeat(672)}😀${'b'.repeat(40)}`, '😀'],
  ['Reddit', 'a joined emoji', 'Share on Reddit', 300, `${'a'.repeat(270)}👨‍👩‍👧${'b'.repeat(40)}`, '👨'],
])('opens the %s composer when the cut falls inside %s, dropping it whole', (site, _case, label, max, claim, emoji) => {
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  mount({ ...realDebate, claim: { ...realDebate.claim, claim } }, '33333333-3333-4333-8333-333333333333');
  fireEvent.click(screen.getByRole('button', { name: label }));

  expect(open).toHaveBeenCalledTimes(1);
  const composer = new URL(open.mock.calls[0][0] as string);
  const text =
    site === 'Reddit' ? composer.searchParams.get('title')! : composer.searchParams.get('text')!.split('\n')[0];
  expect(text).toMatch(/…\. Watch the debate on Geo!$/);
  expect(text.length).toBeLessThanOrEqual(max);
  expect(text).not.toContain(emoji);
  const prefix = text.slice(0, -'…. Watch the debate on Geo!'.length);
  expect(claim.startsWith(prefix)).toBe(true);
  const boundaries = [...new Intl.Segmenter().segment(claim)].map(({ index, segment }) => index + segment.length);
  expect(boundaries).toContain(prefix.length);
});

it.each(cases.slice(0, 3))('correlates the tagged %s destination with its synchronous handoff', (label, method) => {
  let recordsAtOpen = -1;
  const open = vi.spyOn(window, 'open').mockImplementation(() => {
    recordsAtOpen = handoffs().length;
    return null;
  });
  window.lytics = {
    getContext: () => ({ is_identified: true }),
    getIdentity: () => ({ personal_space_id: realDebate.participants[0].profile_space_id }),
  };
  mount(realDebate);
  fireEvent.click(screen.getByRole('button', { name: label }));
  const composer = new URL(open.mock.calls[0][0] as string);
  const destination =
    method === 'linkedin' ? composer.searchParams.get('text')!.split('\n').at(-1)! : composer.searchParams.get('url')!;
  expect(recordsAtOpen).toBe(0);
  expect(handoffs()).toHaveLength(1);
  expect(handoffs()[0][1]).toMatchObject({
    ...parseShareLink(destination),
    method,
    sharer_role: 'debater',
    handoff_kind: 'composer_requested',
    space_id: 'space',
  });
  expect(destination).not.toContain(realDebate.participants[0].profile_space_id);
});

it('gives repeated copies different IDs and never counts downloads as link handoffs', async () => {
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
  mount(realDebate);
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  await waitFor(() => expect(handoffs()).toHaveLength(1));
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  await waitFor(() => expect(handoffs()).toHaveLength(2));
  const ids = write.mock.calls.map(([url]) => parseShareLink(url)!.share_id);
  expect(ids[0]).not.toBe(ids[1]);
  expect(handoffs().map(([, props]) => props.share_id)).toEqual(ids);
  press('Download debate video');
  expect(handoffs()).toHaveLength(2);
});

// GEO-3809 moved Copy link into useCopyDebateLink, which the Best debates popup shares: the sheet's
// copy still says so, and still records every event it did, as the Share sheet's.
it('copies the link with its toast and every share event, as the Share sheet', async () => {
  (window as { dataLayer?: Record<string, unknown>[] }).dataLayer = [];
  const write = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
  mount(realDebate);
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
  expect(mocks.toast.mock.calls[0][0].props.children).toBe('Link copied!');
  expect(new URL(write.mock.calls[0][0]).pathname).toBe(`/debate/${realDebate.id}`);
  expect(handoffs()).toEqual([
    ['share_link_handoff', expect.objectContaining({ component: 'share_dialog', overlay: 'modal', space_id: 'space' })],
  ]);
  expect(completed()).toEqual([
    [
      'action_completed',
      expect.objectContaining({ component: 'share_dialog', action_kind: 'share', outcome: 'succeeded' }),
    ],
  ]);
  expect(mocks.capture).toHaveBeenCalledWith('debate_share_action', {
    debate_id: realDebate.id,
    space_id: 'space',
    method: 'copy_link',
  });
  const dataLayer = (window as { dataLayer?: Record<string, unknown>[] }).dataLayer!;
  expect(dataLayer.filter(entry => entry.event === 'geo_share')).toEqual([
    expect.objectContaining({ debate_id: realDebate.id, space_id: 'space', share_method: 'copy_link' }),
  ]);
});

it('says the link could not be copied when the clipboard rejects', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  });
  mount(realDebate);
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  await waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
  expect(mocks.toast.mock.calls[0][0].props.children).toBe('Could not copy link.');
  expect(completed()[0][1]).toMatchObject({
    component: 'share_dialog',
    outcome: 'failed',
    failure_code: 'unavailable',
  });
  expect(mocks.capture).not.toHaveBeenCalledWith('debate_share_action', expect.anything());
});

it('does not record a link handoff when the clipboard rejects', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
  });
  mount(realDebate);
  fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
  await waitFor(() => expect(completed()).toHaveLength(1));
  expect(handoffs()).toHaveLength(0);
});

/*
 * The X tile is always the link composer, and the video is its own tile: on a phone, one X tile
 * opened either the composer or the system share sheet (every app, not just X) depending on whether
 * the video had finished downloading, and nobody could tell which they would get.
 */
it('keeps X as the link composer even where the device can share the video', () => {
  mocks.canShareVideo = true;
  mount();

  fireEvent.click(screen.getByRole('button', { name: 'Share on X' }));

  expect(mocks.windowOpen.mock.calls[0][0]).toContain('twitter.com/intent/tweet');
  expect(mocks.handoff).not.toHaveBeenCalled();
});

it.each([
  [true, 'Share debate video', 'Share video'],
  [false, 'Download debate video', 'Download'],
])('names the video tile for what it will do when canShare is %s', (canShare, ariaLabel, label) => {
  mocks.canShareVideo = canShare;
  mount();

  expect(screen.getByRole('button', { name: ariaLabel })).toBeTruthy();
  expect(screen.getByText(label)).toBeTruthy();
});

it('downloads the video on a desktop pointer, even where canShare accepts the file', () => {
  mocks.canShareVideo = true;
  mocks.coarsePointer = false;
  mount();

  expect(screen.getByText('Download')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Download debate video' }));
  fireEvent.click(screen.getByRole('button', { name: 'With captions' }));

  expect(mocks.handoff).not.toHaveBeenCalled();
  expect(mocks.download).toHaveBeenCalledTimes(1);
});

const shareVideo = (captions = 'With captions') => {
  fireEvent.click(screen.getByRole('button', { name: 'Share debate video' }));
  fireEvent.click(screen.getByRole('button', { name: captions }));
};

it('hands the chosen video to the share sheet with a link tagged as a native share', async () => {
  mocks.canShareVideo = true;
  mount(realDebate);
  shareVideo();
  expect(screen.getByRole('heading', { name: 'Share video' })).toBeTruthy();
  await waitFor(() => expect(handoffs()).toHaveLength(1));

  const shared = mocks.handoff.mock.calls[0][0];
  expect(shared).toMatchObject({ debateId: realDebate.id, file: { name: 'captioned.mp4' }, variant: 'captioned' });
  expect(shared).not.toHaveProperty('onUnshareable');
  expect(shared.text).toMatch(/^Private claim text\. Watch the debate on Geo! /);
  const destination = new URL(shared.text.split(' ').at(-1));
  expect(parseShareLink(destination)).toMatchObject({ method: 'native_share' });
  expect(handoffs()[0][1]).toMatchObject({
    ...parseShareLink(destination),
    handoff_kind: 'composer_requested',
  });
  expect(mocks.capture).toHaveBeenCalledWith(
    'debate_share_action',
    expect.objectContaining({ method: 'native_share', captions: true })
  );
  expect((window as Window & { dataLayer?: Record<string, unknown>[] }).dataLayer).toContainEqual(
    expect.objectContaining({ event: 'geo_share', share_method: 'native_share' })
  );
  expect(mocks.download).not.toHaveBeenCalled();
});

it('asks for another tap when the video finishes preparing after the choice', () => {
  mocks.canShareVideo = true;
  mocks.status = 'preparing';
  const view = mount();
  shareVideo();
  expect(screen.getByText(/Preparing…/)).toBeTruthy();

  mocks.status = 'ready';
  view.rerender(
    <DebateShareDialog
      open
      onOpenChange={vi.fn()}
      debate={debate}
      spaceId="space"
      openerRef={React.createRef<HTMLButtonElement>()}
    />
  );

  expect(screen.getByText('Ready. Tap to share.')).toBeTruthy();
  expect(mocks.handoff).not.toHaveBeenCalled();
});

it('retries a video that failed to prepare instead of sharing it', () => {
  mocks.canShareVideo = true;
  mocks.status = 'error';
  mount();
  shareVideo();

  expect(mocks.retry).toHaveBeenCalledTimes(1);
  expect(mocks.handoff).not.toHaveBeenCalled();
});

it('records nothing when the share sheet is closed', async () => {
  mocks.canShareVideo = true;
  mocks.handoff.mockRejectedValue(new DOMException('Share canceled', 'AbortError'));
  mount(realDebate);
  shareVideo();
  await waitFor(() => expect(mocks.handoff).toHaveBeenCalled());
  await Promise.resolve();

  expect(handoffs()).toHaveLength(0);
  expect(mocks.capture).not.toHaveBeenCalledWith('debate_share_action', expect.anything());
  expect(mocks.toast).not.toHaveBeenCalled();
});

// `handoffPreparedSocialVideo` downloads the file itself when the browser refuses the share.
it('records a refused share that fell back to a download as a download, not a link handoff', async () => {
  mocks.canShareVideo = true;
  mocks.handoff.mockResolvedValue('download');
  mount(realDebate);
  shareVideo();
  await waitFor(() =>
    expect(mocks.capture).toHaveBeenCalledWith('debate_share_action', expect.objectContaining({ method: 'download' }))
  );

  expect(handoffs()).toHaveLength(0);
});

it('ignores a second choice while the share sheet is open', () => {
  mocks.canShareVideo = true;
  mocks.handoff.mockReturnValue(new Promise(() => {}));
  mount();
  shareVideo();
  fireEvent.click(screen.getByRole('button', { name: 'With captions' }));

  expect(mocks.handoff).toHaveBeenCalledTimes(1);
});

it.each([...cases.slice(0, 3), ['Copy link', 'copy_link']] as const)(
  'hands out the debates app link with the long share tags from %s (GEO-3695)',
  async (label, method) => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: write } });
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    mount(realDebate);
    fireEvent.click(screen.getByRole('button', { name: label }));
    let destination: URL;
    if (method === 'copy_link') {
      await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
      destination = new URL(write.mock.calls[0][0]);
    } else {
      const composer = new URL(open.mock.calls[0][0] as string);
      destination = new URL(
        method === 'linkedin'
          ? composer.searchParams.get('text')!.split('\n').at(-1)!
          : composer.searchParams.get('url')!
      );
    }
    expect(destination.origin).toBe('https://debates.geobrowser.io');
    expect(destination.pathname).toBe(`/debate/${realDebate.id}`);
    // The debates app has no proxy to expand the short code; it reads the campaign tags directly.
    expect(destination.searchParams.has('si')).toBe(false);
    expect(destination.searchParams.get('utm_medium')).toBe('share');
    expect(parseShareLink(destination)).toMatchObject({ method, share_content_id: realDebate.id });
  }
);

describe('moment files made on request (GEO-3925)', () => {
  const exportStatus = (status: string) => ({ status, moment_count: 5, reduced_clips: 0 });
  /** What the read made on opening the step answers, as React Query's `refetch` resolves. */
  const freshRead = (status: string | null) =>
    mocks.mediaRefetch.mockResolvedValue({
      data: { artifacts: mocks.artifacts, ...(status === null ? {} : { moment_export: exportStatus(status) }) },
      isError: false,
    });
  const openStep = async () => {
    fireEvent.click(screen.getByRole('button', { name: /debate video/ }));
    await act(async () => {});
  };
  const closeStep = () => fireEvent.click(screen.getByRole('button', { name: 'Back to share options' }));
  const row = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(`^${name}`) });
  const sheet = (open = true) => (
    <DebateShareDialog
      open={open}
      onOpenChange={vi.fn()}
      debate={debate}
      spaceId="space"
      openerRef={React.createRef<HTMLButtonElement>()}
    />
  );

  it('asks once per opening when the fresh read has no moment files coming', async () => {
    // The cached read says ready; the read made on opening is the one that counts.
    mocks.momentExport = exportStatus('ready');
    freshRead('unavailable');
    const view = render(sheet());
    expect(mocks.requestMomentExport).not.toHaveBeenCalled();
    await openStep();
    expect(mocks.requestMomentExport).toHaveBeenCalledTimes(1);
    // Re-renders of the open step, including the answer landing, ask nothing more.
    view.rerender(sheet());
    await act(async () => {});
    expect(mocks.requestMomentExport).toHaveBeenCalledTimes(1);

    closeStep();
    await openStep();
    expect(mocks.requestMomentExport).toHaveBeenCalledTimes(2);

    // Closing the whole sheet and opening it again is another opening.
    view.rerender(sheet(false));
    view.rerender(sheet(true));
    await openStep();
    expect(mocks.requestMomentExport).toHaveBeenCalledTimes(3);
    expect(mocks.mediaRefetch).toHaveBeenCalledTimes(3);
  });

  it.each([['ready'], ['preparing'], [null]])('asks for nothing when the fresh read says %s', async status => {
    mocks.momentExport = exportStatus('unavailable');
    freshRead(status);
    render(sheet());
    await openStep();
    expect(mocks.mediaRefetch).toHaveBeenCalledTimes(1);
    expect(mocks.requestMomentExport).not.toHaveBeenCalled();
  });

  it('asks for nothing when the fresh read failed, even if the cached one says unavailable', async () => {
    mocks.momentExport = exportStatus('unavailable');
    mocks.mediaRefetch.mockResolvedValue({
      data: { artifacts: mocks.artifacts, moment_export: exportStatus('unavailable') },
      isError: true,
    });
    render(sheet());
    await openStep();
    expect(mocks.requestMomentExport).not.toHaveBeenCalled();
  });

  it('asks for nothing when the step closes before the fresh read returns', async () => {
    let answer: (value: unknown) => void = () => {};
    mocks.mediaRefetch.mockReturnValue(new Promise(resolve => (answer = resolve)));
    render(sheet());
    fireEvent.click(screen.getByRole('button', { name: /debate video/ }));
    closeStep();
    await act(async () => {
      answer({ data: { artifacts: mocks.artifacts, moment_export: exportStatus('unavailable') }, isError: false });
    });
    expect(mocks.requestMomentExport).not.toHaveBeenCalled();
  });

  it('shows the rows as being made with a spinner, then as files once ready', async () => {
    mocks.momentExport = exportStatus('preparing');
    freshRead('preparing');
    const view = render(sheet());
    await openStep();
    for (const name of ['9:16 video', '4:5 video', 'Cover image']) {
      expect(row(name).disabled).toBe(true);
      expect(row(name)).toHaveAttribute('aria-busy', 'true');
      expect(row(name).textContent).toBe(`${name}Being made. Usually ready in about 5 minutes.`);
      expect(row(name).querySelector('svg')).not.toBeNull();
    }
    // The poll comes back ready: the rows are plain download rows.
    mocks.artifacts = [
      { kind: 'social_video' },
      { kind: 'moments_video_vertical' },
      { kind: 'moments_video_portrait' },
      { kind: 'moments_cover' },
    ];
    mocks.momentExport = exportStatus('ready');
    view.rerender(sheet());
    for (const name of ['9:16 video', '4:5 video', 'Cover image']) {
      expect(row(name).disabled).toBe(false);
      expect(row(name)).not.toHaveAttribute('aria-busy');
      expect(row(name).textContent).toBe(name);
    }
    expect(mocks.download).not.toHaveBeenCalled();
  });

  it('polls only while the download step is open', async () => {
    mocks.momentExport = exportStatus('preparing');
    freshRead('preparing');
    const view = render(sheet());
    expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: false });
    await openStep();
    expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: true });
    closeStep();
    expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: false });
    await openStep();
    expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: true });
    view.rerender(sheet(false));
    expect(mocks.mediaOptions).toHaveBeenLastCalledWith({ pollMomentExport: false });
  });
});
