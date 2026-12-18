'use client';

import { Content, Overlay, Portal, Root, Title } from '@radix-ui/react-dialog';
import cx from 'classnames';
import * as React from 'react';

import { Close } from '~/design-system/icons/close';
import { Copy } from '~/design-system/icons/copy';
import { Link as LinkIcon } from '~/design-system/icons/link';
import { LinkedIn } from '~/design-system/icons/linkedin';
import { Reddit } from '~/design-system/icons/reddit';
import { Upload } from '~/design-system/icons/upload';
import { XIcon } from '~/design-system/icons/x';

import { OverlayIconButton, OverlayShareIcon } from './overlay-icon-button';
import { TOUCH_HIT_AREA } from './touch-target';

export interface SpaceSharePayload {
  /** Human-readable title (e.g. "Amalfi Coast", "Summer in Europe", or "Travel"). */
  title: string;
  /** Optional subtitle/description included in social share text. */
  text?: string;
  /** Relative path or absolute URL to share (resolved against `window.location.origin` on client). */
  pathOrUrl: string;
  /** Optional plain-text summary/list that can be copied separately (e.g. an itinerary or playlist). */
  copyText?: string;
  /** Optional label for the `copyText` tile (default `"Copy list"`). */
  copyTextLabel?: string;
}

export type SpaceShareMethod = 'reddit' | 'x' | 'linkedin' | 'copy_link' | 'copy_text' | 'native';

const SpaceShareListenerContext = React.createContext<
  ((payload: SpaceSharePayload, method: SpaceShareMethod) => void) | null
>(null);

/** Lets a Space app hear about shares made from any share sheet below it (for analytics). */
export const SpaceShareListener = SpaceShareListenerContext.Provider;

function resolveAbsoluteUrl(pathOrUrl: string): string {
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  if (typeof window === 'undefined') return `https://www.geobrowser.io${pathOrUrl}`;
  return `${window.location.origin}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall back to execCommand below */
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function ShareActionTile({
  label,
  ariaLabel,
  onClick,
  tile,
}: {
  label: string;
  ariaLabel: string;
  onClick: () => void;
  tile: React.ReactNode;
}) {
  return (
    <div className="flex w-12 flex-col items-center gap-1.5">
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full transition-transform hover:scale-[1.06]"
      >
        {tile}
      </button>
      <span className="w-full text-center text-[11px] leading-tight text-grey-04">{label}</span>
    </div>
  );
}

/**
 * Reusable Share sheet matching GeoGenesis's native `DebateShareDialog`:
 * one-tap handoffs to Reddit, X, LinkedIn, Copy link, optional Copy list, and native Web Share.
 */
export function SpaceShareDialog({
  open,
  onOpenChange,
  payload,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payload: SpaceSharePayload;
}) {
  const [copiedKind, setCopiedKind] = React.useState<'link' | 'text' | null>(null);
  const onShared = React.useContext(SpaceShareListenerContext);
  const reportShare = (method: SpaceShareMethod) => onShared?.(payload, method);
  const [canNativeShare, setCanNativeShare] = React.useState(false);

  React.useEffect(() => {
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, []);

  React.useEffect(() => {
    if (!open) setCopiedKind(null);
  }, [open]);

  const absoluteUrl = resolveAbsoluteUrl(payload.pathOrUrl);
  const shareMessage = payload.text ? `${payload.title} — ${payload.text}` : payload.title;

  const openComposer = (href: string) => {
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  const handleReddit = () => {
    reportShare('reddit');
    openComposer(
      `https://www.reddit.com/submit?url=${encodeURIComponent(absoluteUrl)}&title=${encodeURIComponent(shareMessage.slice(0, 300))}`
    );
  };

  const handleX = () => {
    reportShare('x');
    openComposer(
      `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareMessage.slice(0, 240))}&url=${encodeURIComponent(absoluteUrl)}`
    );
  };

  const handleLinkedIn = () => {
    reportShare('linkedin');
    openComposer(
      `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(`${shareMessage.slice(0, 600)}\n${absoluteUrl}`)}`
    );
  };

  const handleCopyLink = async () => {
    const ok = await copyToClipboard(absoluteUrl);
    if (ok) {
      reportShare('copy_link');
      setCopiedKind('link');
      setTimeout(() => setCopiedKind(prev => (prev === 'link' ? null : prev)), 2200);
    }
  };

  const handleCopyText = async () => {
    if (!payload.copyText) return;
    const ok = await copyToClipboard(`${payload.copyText}\n\n${absoluteUrl}`);
    if (ok) {
      reportShare('copy_text');
      setCopiedKind('text');
      setTimeout(() => setCopiedKind(prev => (prev === 'text' ? null : prev)), 2200);
    }
  };

  const handleNativeShare = async () => {
    try {
      await navigator.share({
        title: payload.title,
        text: payload.text,
        url: absoluteUrl,
      });
      reportShare('native');
      onOpenChange(false);
    } catch {
      /* user cancelled native share sheet */
    }
  };

  return (
    <Root open={open} onOpenChange={onOpenChange}>
      <Portal>
        <Overlay className="fixed inset-0 z-[10002] bg-text/20 backdrop-blur-[1px]" />
        <Content
          aria-describedby={undefined}
          onClick={event => event.stopPropagation()}
          className="fixed top-1/2 left-1/2 z-[10003] -translate-x-1/2 -translate-y-1/2 focus:outline-hidden"
        >
          <div className="flex min-h-[154px] w-[356px] max-w-[calc(100vw-2rem)] flex-col rounded-xl bg-white px-6 py-5 shadow-card">
            <div className="relative flex items-center justify-center">
              <Title className="m-0 text-[20px] leading-tight font-medium tracking-[-0.4px] text-[#212B2E]">
                Share
              </Title>
              <button
                type="button"
                aria-label="Close share sheet"
                onClick={() => onOpenChange(false)}
                className={cx(
                  'absolute right-0 grid size-6 cursor-pointer place-items-center rounded-full text-grey-04 transition-colors hover:bg-grey-01 hover:text-text',
                  TOUCH_HIT_AREA
                )}
              >
                <Close />
              </button>
            </div>

            <p className="m-0 mt-1.5 truncate text-center text-[13px] text-grey-04">{payload.title}</p>

            <div className="mt-5 flex flex-wrap justify-center gap-3.5">
              <ShareActionTile label="Reddit" ariaLabel="Share on Reddit" onClick={handleReddit} tile={<Reddit />} />
              <ShareActionTile
                label="X"
                ariaLabel="Share on X"
                onClick={handleX}
                tile={
                  <span className="grid size-10 place-items-center rounded-full bg-black text-white">
                    <XIcon />
                  </span>
                }
              />
              <ShareActionTile
                label="LinkedIn"
                ariaLabel="Share on LinkedIn"
                onClick={handleLinkedIn}
                tile={<LinkedIn />}
              />
              <ShareActionTile
                label={copiedKind === 'link' ? 'Copied!' : 'Copy link'}
                ariaLabel="Copy link"
                onClick={() => void handleCopyLink()}
                tile={
                  <span
                    className={cx(
                      'grid size-10 place-items-center rounded-full transition-colors',
                      copiedKind === 'link' ? 'bg-ctaTertiary text-ctaPrimary' : 'bg-divider text-text'
                    )}
                  >
                    <LinkIcon />
                  </span>
                }
              />
              {payload.copyText && (
                <ShareActionTile
                  label={copiedKind === 'text' ? 'Copied!' : (payload.copyTextLabel ?? 'Copy list')}
                  ariaLabel={payload.copyTextLabel ?? 'Copy list'}
                  onClick={() => void handleCopyText()}
                  tile={
                    <span
                      className={cx(
                        'grid size-10 place-items-center rounded-full transition-colors',
                        copiedKind === 'text' ? 'bg-ctaTertiary text-ctaPrimary' : 'bg-divider text-text'
                      )}
                    >
                      <Copy />
                    </span>
                  }
                />
              )}
              {canNativeShare && (
                <ShareActionTile
                  label="More"
                  ariaLabel="Open system share sheet"
                  onClick={() => void handleNativeShare()}
                  tile={
                    <span className="grid size-10 place-items-center rounded-full bg-divider text-text">
                      <Upload />
                    </span>
                  }
                />
              )}
            </div>
          </div>
        </Content>
      </Portal>
    </Root>
  );
}

export interface SpaceShareButtonProps {
  payload: SpaceSharePayload;
  variant?: 'card' | 'row' | 'icon' | 'pill' | 'hero';
  label?: string;
  className?: string;
}

/**
 * Trigger button + Share sheet for any Space app's hero, photo cards, list rows, detail pages, and collections.
 */
export function SpaceShareButton({ payload, variant = 'pill', label = 'Share', className }: SpaceShareButtonProps) {
  const [open, setOpen] = React.useState(false);

  return (
    <>
      {variant === 'card' ? (
        <OverlayIconButton
          icon={<OverlayShareIcon />}
          aria-label={`Share ${payload.title}`}
          title={`Share ${payload.title}`}
          className={className}
          onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            setOpen(true);
          }}
        />
      ) : (
        <button
          type="button"
          aria-label={`Share ${payload.title}`}
          title={`Share ${payload.title}`}
          onClick={event => {
            event.preventDefault();
            event.stopPropagation();
            setOpen(true);
          }}
          className={cx(
            'inline-flex shrink-0 cursor-pointer items-center justify-center transition-colors',
            variant === 'row' && 'size-7 rounded-full border border-grey-02 bg-white text-text hover:border-text',
            variant === 'icon' && 'size-10 rounded-full border border-grey-02 bg-white text-text hover:border-text',
            variant === 'pill' &&
              'h-8 gap-1.5 rounded-full border border-grey-02 bg-white px-3 text-[12.5px] font-medium text-text hover:border-text',
            variant === 'hero' &&
              'h-9 gap-1.5 rounded-full border border-grey-02 bg-white px-4 text-[13px] font-medium text-text hover:border-text',
            className
          )}
        >
          <span className="grid size-3.5 place-items-center" aria-hidden>
            <Upload />
          </span>
          {(variant === 'pill' || variant === 'hero') && <span>{label}</span>}
        </button>
      )}

      <SpaceShareDialog open={open} onOpenChange={setOpen} payload={payload} />
    </>
  );
}
