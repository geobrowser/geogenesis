'use client';

import * as React from 'react';

import cx from 'classnames';

import { Spinner } from '~/design-system/spinner';
import { Text } from '~/design-system/text';

import type { DebateMediaResponse } from './api';
import { hasMediaArtifact } from './playback-utils';
import {
  MOMENT_VARIANTS,
  type PreparedSocialVideo,
  SOCIAL_VIDEO_VARIANTS,
  type SocialVideoVariant,
  isMomentVariant,
  usePreparedSocialVideo,
} from './social-video-share';

const VARIANT_LABELS: Record<SocialVideoVariant, string> = {
  captioned: 'With captions',
  uncaptioned: 'Without captions',
  moments_9x16: '9:16 video',
  moments_4x5: '4:5 video',
  moments_cover: 'Cover image',
};

const FULL_DEBATE_VARIANTS = ['captioned', 'uncaptioned'] as const satisfies readonly SocialVideoVariant[];

/**
 * The files the download step offers, and which one the person picked: the full debate with or
 * without captions (GEO-3442), and the moments reel as a 9:16 video, a 4:5 video and a cover image
 * (GEO-3925).
 *
 * The captioned file is prepared as soon as the surface opens, as it always was, so choosing it
 * hands off at once. Every other file is fetched only after it is chosen: preparing them up front
 * would multiply the data for everyone who opens the sheet and only copies a link. A debate without
 * a file's artifact in `media` offers it as unavailable, or, for a moment file the server is still
 * making, as pending. The moment rows are left out entirely when `media` has no `moment_export`
 * (the feature is off for this person, the server predates it, or the debate has no reel).
 *
 * `handoff` runs straight from the choice's click when the file is ready, inside the person's
 * gesture. When it is not, the choice waits, and `canHandoffWithoutGesture` decides what happens
 * once it is ready: a download can start on its own, but the system share sheet only opens from a
 * tap, so that case leaves the ready row for a second tap instead of failing.
 */
export function useSocialVideoCaptionChoice({
  debateId,
  media,
  enabled,
  includePreview,
  handoff,
  canHandoffWithoutGesture,
  refetchMedia,
}: {
  debateId: string;
  media: DebateMediaResponse | undefined;
  enabled: boolean;
  includePreview: boolean;
  handoff: (video: PreparedSocialVideo, variant: SocialVideoVariant) => void;
  canHandoffWithoutGesture: (video: PreparedSocialVideo) => boolean;
  /** Asks the server again when a moment file it listed is gone, so the row shows its new state. */
  refetchMedia?: () => void;
}) {
  const momentExport = media?.moment_export ?? null;
  const available = (variant: SocialVideoVariant) =>
    variant === 'captioned' ||
    ((!isMomentVariant(variant) || momentExport !== null) &&
      hasMediaArtifact(media, SOCIAL_VIDEO_VARIANTS[variant].kind));
  // Each chosen file, with the version of its artifact it was chosen against.
  const [requested, setRequested] = React.useState<ReadonlyMap<SocialVideoVariant, string>>(() => new Map());
  const chosen = (variant: SocialVideoVariant) =>
    available(variant) && requested.get(variant) === artifactVersion(media, variant);
  const [pending, setPending] = React.useState<SocialVideoVariant | null>(null);
  // Closing the surface or moving it to another debate forgets every choice. This runs during
  // render (React's "adjust state when a prop changes"), not in an effect: an effect would run in
  // the same commit as `forgetDropped` below, which still sees the old `pending` and would re-add
  // it for the new debate's file, fetching it with no tap.
  const [seen, setSeen] = React.useState({ debateId, enabled });
  if (seen.debateId !== debateId || seen.enabled !== enabled) {
    setSeen({ debateId, enabled });
    if (seen.debateId !== debateId || !enabled) {
      setRequested(new Map());
      setPending(null);
    }
  }
  // A moment file listed when the sheet loaded can be replaced by a newer cut before it is chosen;
  // its URL then answers 404, and the fresh media response drops it and says it is being made.
  const onDemand = (variant: SocialVideoVariant) => ({
    enabled: enabled && chosen(variant),
    includePreview: false,
    variant,
    onMissing: isMomentVariant(variant) ? () => refetchMedia?.() : undefined,
  });
  const videos: Record<SocialVideoVariant, PreparedSocialVideo> = {
    captioned: usePreparedSocialVideo(debateId, { enabled, includePreview }),
    uncaptioned: usePreparedSocialVideo(debateId, onDemand('uncaptioned')),
    moments_9x16: usePreparedSocialVideo(debateId, onDemand('moments_9x16')),
    moments_4x5: usePreparedSocialVideo(debateId, onDemand('moments_4x5')),
    moments_cover: usePreparedSocialVideo(debateId, onDemand('moments_cover')),
  };

  // A chosen file the server drops or replaces (a moment file re-made for a newer cut keeps its
  // kind and artifact id) is forgotten, so the file fetched for the old one is never handed off,
  // and the new one waits for a tap instead of fetching and downloading on its own. The exception
  // is the row the person is waiting on: if its file is still offered, only newer (a listing older
  // than the file the tap fetched), the choice follows the new version. The render that saw the
  // change already let the old file go, so the new one is fetched.
  // `follow` has to stay in this effect. It relies on that render committing with the row disabled,
  // so the prepared-video hook's own effect drops the old file before the choice is re-keyed. Worked
  // out during render, the hook would never be disabled, and would hand off the old file as the new.
  const dropped = [...requested.keys()].filter(variant => !chosen(variant)).join(',');
  const forgetDropped = React.useEffectEvent((gone: ReadonlySet<string>) => {
    const follow = pending !== null && gone.has(pending) && available(pending) ? pending : null;
    setRequested(current => {
      const kept = new Map([...current].filter(([variant]) => !gone.has(variant)));
      if (follow) kept.set(follow, artifactVersion(media, follow));
      return kept;
    });
    if (!follow) setPending(current => (current && gone.has(current) ? null : current));
  });
  React.useEffect(() => {
    if (dropped) forgetDropped(new Set(dropped.split(',')));
  }, [dropped]);

  // Reads the latest file and callbacks without re-running on every render: the prepared videos
  // are new objects each render, and only a status change can make a waiting choice ready. A file
  // for a version the listing has moved past waits too: in the commit that sees the move, the
  // prepared-video hook has not let the old file go yet.
  const handOffWhenReady = React.useEffectEvent(() => {
    const video = pending ? videos[pending] : null;
    if (!pending || !video || video.status !== 'ready') return;
    if (pending !== 'captioned' && !chosen(pending)) return;
    if (!canHandoffWithoutGesture(video)) return;
    setPending(null);
    handoff(video, pending);
  });
  const pendingStatus = pending ? videos[pending].status : null;
  React.useEffect(() => {
    handOffWhenReady();
  }, [pending, pendingStatus]);

  const choose = (variant: SocialVideoVariant) => {
    if (!available(variant)) return;
    const video = videos[variant];
    if (variant !== 'captioned' && !chosen(variant)) {
      setRequested(current => new Map(current).set(variant, artifactVersion(media, variant)));
      setPending(variant);
      return;
    }
    if (video.status === 'ready') {
      setPending(null);
      handoff(video, variant);
      return;
    }
    if (video.status === 'error') video.retry();
    setPending(variant);
  };

  const option = (variant: SocialVideoVariant): SocialVideoCaptionOption => {
    const video = videos[variant];
    const status: SocialVideoCaptionOption['status'] = !available(variant)
      ? isMomentVariant(variant) && momentExport?.status === 'preparing'
        ? 'being_made'
        : 'unavailable'
      : pending !== variant
        ? 'idle'
        : // Checked before `ready`: the file the hook holds can be for a version the listing has moved past.
          variant !== 'captioned' && !chosen(variant)
          ? 'preparing'
          : video.status === 'ready'
            ? 'awaiting_tap'
            : video.status;
    return { variant, status, progressPercent: video.progressPercent, error: video.error };
  };

  const options = FULL_DEBATE_VARIANTS.map(option);
  const momentOptions = momentExport ? MOMENT_VARIANTS.map(option) : null;

  return {
    captioned: videos.captioned,
    options,
    /** `null` when the step offers no moment files at all. */
    moments: momentOptions && {
      options: momentOptions,
      reducedClips: momentExport?.status === 'ready' && momentExport.reduced_clips > 0,
    },
    choose,
    cancel: () => setPending(null),
  };
}

/**
 * Which file a variant's artifact is. A re-render upserts the row by kind, keeping its id, so the
 * size and the moment files' `reel_key` are what change.
 */
function artifactVersion(media: DebateMediaResponse | undefined, variant: SocialVideoVariant): string {
  const artifact = media?.artifacts.find(candidate => candidate.kind === SOCIAL_VIDEO_VARIANTS[variant].kind);
  return artifact ? JSON.stringify([artifact.id, artifact.byte_size, artifact.metadata?.reel_key ?? null]) : '';
}

export type SocialVideoCaptionOption = {
  variant: SocialVideoVariant;
  /**
   * `idle` until chosen. `awaiting_tap` is a chosen file that is ready but needs another tap,
   * because only a tap may open the system share sheet. `being_made` is a moment file the server
   * is still making for the current reel.
   */
  status: 'idle' | 'preparing' | 'error' | 'unavailable' | 'being_made' | 'awaiting_tap';
  progressPercent: number | null;
  error: string | null;
};

export type SocialVideoMomentOptions = {
  options: SocialVideoCaptionOption[];
  /** Some moments came from the feed's smaller clips, so the step says they look softer. */
  reducedClips: boolean;
};

/**
 * The download choices, as rows. Without moment files it is the two caption rows alone, as before
 * GEO-3925; with them, the caption rows sit under "Full debate" and the moment rows under
 * "Moments". `readyAction` names what a second tap does, e.g. "share".
 */
export function SocialVideoCaptionChoiceRows({
  options,
  moments,
  onChoose,
  readyAction,
  disabled,
}: {
  options: SocialVideoCaptionOption[];
  moments?: SocialVideoMomentOptions | null;
  onChoose: (variant: SocialVideoVariant) => void;
  readyAction: string;
  disabled?: boolean;
}) {
  const rows = (group: SocialVideoCaptionOption[]) =>
    group.map(option => (
      <ChoiceRow
        key={option.variant}
        option={option}
        onChoose={onChoose}
        readyAction={readyAction}
        disabled={disabled}
      />
    ));

  if (!moments) {
    return (
      <div role="group" aria-label="Captions" className="flex flex-col gap-2">
        {rows(options)}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <ChoiceGroup heading="Full debate">{rows(options)}</ChoiceGroup>
      <ChoiceGroup heading="Moments">
        {rows(moments.options)}
        {moments.reducedClips && (
          <Text as="span" variant="footnote" color="grey-04">
            Some clips are lower quality.
          </Text>
        )}
      </ChoiceGroup>
    </div>
  );
}

function ChoiceGroup({ heading, children }: { heading: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={heading} className="flex flex-col gap-2">
      <Text as="span" variant="breadcrumb" color="grey-04">
        {heading}
      </Text>
      {children}
    </div>
  );
}

function ChoiceRow({
  option,
  onChoose,
  readyAction,
  disabled,
}: {
  option: SocialVideoCaptionOption;
  onChoose: (variant: SocialVideoVariant) => void;
  readyAction: string;
  disabled?: boolean;
}) {
  const moment = isMomentVariant(option.variant);
  const { noun } = SOCIAL_VIDEO_VARIANTS[option.variant];
  const hint =
    option.status === 'unavailable'
      ? 'Not available for this debate'
      : option.status === 'being_made'
        ? 'Being made. Usually ready in about 5 minutes.'
        : option.status === 'preparing'
          ? `Preparing…${option.progressPercent !== null ? ` ${option.progressPercent}%` : ''}`
          : option.status === 'error'
            ? // The moment rows keep to the approved copy; the full-debate rows show the cause, as before.
              `${moment ? `Could not prepare the ${noun}.` : (option.error ?? 'Could not prepare the video.')} Tap to retry.`
            : option.status === 'awaiting_tap'
              ? `Ready. Tap to ${readyAction}.`
              : null;
  const inactive = option.status === 'unavailable' || option.status === 'being_made';
  // Both are work in progress: a file on its way to this device, or moments files the server is making.
  const busy = option.status === 'preparing' || option.status === 'being_made';
  return (
    <button
      type="button"
      onClick={() => onChoose(option.variant)}
      disabled={disabled || inactive || option.status === 'preparing'}
      aria-busy={busy || undefined}
      data-geo-analytics-label={`Debate download ${moment ? 'Moments' : 'Full debate'} ${VARIANT_LABELS[option.variant]}`}
      data-geo-analytics-intent="debate_share_action"
      className={cx(
        'flex min-h-11 w-full items-center justify-between gap-3 rounded-lg border border-grey-02 px-4 py-2 text-left',
        'transition-colors hover:bg-bg disabled:cursor-not-allowed disabled:hover:bg-transparent'
      )}
    >
      <span className="flex min-w-0 flex-col">
        <Text as="span" variant="metadataMedium" color={inactive ? 'grey-04' : 'text'}>
          {VARIANT_LABELS[option.variant]}
        </Text>
        {hint && (
          <span aria-live="polite">
            <Text as="span" variant="footnote" color={option.status === 'error' ? 'red-01' : 'grey-04'}>
              {hint}
            </Text>
          </span>
        )}
      </span>
      {busy && <Spinner />}
    </button>
  );
}
