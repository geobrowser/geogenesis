'use client';

import { Content, Overlay, Portal, Root, Title } from '@radix-ui/react-dialog';

import * as React from 'react';

import { useActionContext } from '~/core/action-context-provider';
import { observeOperation } from '~/core/analytics-operations';
import { COPY_LINK_FAILED_COPY, COPY_LINK_LABEL, LINK_COPIED_COPY } from '~/core/debates/browse/use-copy-debate-link';
import { xShareMessage } from '~/core/debates/browse/x-share-message';
import { useToast } from '~/core/hooks/use-toast';
import { NavUtils } from '~/core/utils/utils';

import { Close } from '~/design-system/icons/close';
import { Link } from '~/design-system/icons/link';
import { LinkedIn } from '~/design-system/icons/linkedin';
import { Reddit } from '~/design-system/icons/reddit';
import { Upload } from '~/design-system/icons/upload';
import { XIcon } from '~/design-system/icons/x';

import { copyShareLink, observeShareLinkHandoff } from './share-handoff';
import { type ShareMethod, createShareLink } from './share-link';

/** What an `EntityShareDialog` can share: the Explore claim and topic cards (GEO-3968, GEO-3969). */
export type ShareableEntityKind = 'claim' | 'topic';

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  kind: ShareableEntityKind;
  entityId: string;
  spaceId: string;
  /** The claim or topic as written; it is the post's text. */
  title: string;
  openerRef: React.RefObject<HTMLElement | null>;
};

const REDDIT_TITLE_MAX = 300;
const LINKEDIN_TEXT_MAX = 700;

/**
 * The Share sheet for a claim or a topic: Reddit, X, LinkedIn, Copy link and, where the device has
 * one, its own share sheet. The debate's sheet (`DebateShareDialog`) is the model, minus its video:
 * the same rows, the same hand-offs and the same share analytics (`share_link_handoff` and the share
 * operation), but the link is the entity's own page on Geo with the short `si` code, which the proxy
 * expands on arrival.
 *
 * The post's text is the claim or topic alone. The debate's tagline ("Watch the debate on Geo!")
 * describes a video these have none of, and no other wording has been approved.
 */
export function EntityShareDialog({ open, onOpenChange, kind, entityId, spaceId, title, openerRef }: Props) {
  const shareScope = { overlay: 'modal', overlay_entity_id: entityId, overlay_entity_type: kind } as const;
  const getContext = useActionContext('share_dialog', kind, entityId, shareScope);
  const [, setToast] = useToast();

  const [canShareNatively, setCanShareNatively] = React.useState(false);
  React.useEffect(
    () =>
      setCanShareNatively(
        typeof navigator.share === 'function' && (window.matchMedia?.('(pointer: coarse)').matches ?? false)
      ),
    []
  );

  const shareLink = (method: ShareMethod) =>
    createShareLink(
      new URL(NavUtils.toEntity(spaceId, entityId), window.location.origin).toString(),
      kind,
      entityId,
      method
    );

  // Cut on whole characters: half of a surrogate pair makes `encodeURIComponent` throw.
  const shareText = (maxLength: number) => {
    const text = title.trim();
    if (text.length <= maxLength) return text;
    let end = 0;
    for (const { index, segment } of new Intl.Segmenter().segment(text)) {
      if (index + segment.length > maxLength - 1) break;
      end = index + segment.length;
    }
    return `${text.slice(0, end).trimEnd()}…`;
  };

  const openComposer = (href: string) => {
    window.open(href, '_blank', 'noopener,noreferrer');
  };

  // Synchronous, so the composer opens inside the click's user activation.
  const handoffShare = (method: ShareMethod, handoff: (url: string) => void) => {
    const link = shareLink(method);
    const context = getContext();
    const recordHandoff = observeShareLinkHandoff(link, { ...context, space_id: spaceId });
    const operation = observeOperation('share', kind, entityId, undefined, context);
    try {
      handoff(link.url);
      recordHandoff('composer_requested');
      // Whether the post was made happens on the other site; the operation cannot know.
      operation.failed('unknown');
    } catch (error) {
      operation.failed('unavailable');
      throw error;
    }
  };

  const onReddit = () =>
    handoffShare('reddit', url =>
      openComposer(
        `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(shareText(REDDIT_TITLE_MAX))}`
      )
    );

  const onX = () =>
    handoffShare('x', url =>
      openComposer(
        `https://twitter.com/intent/tweet?text=${encodeURIComponent(xShareMessage(title))}&url=${encodeURIComponent(url)}`
      )
    );

  // `share-offsite` ignores any text param, so the feed composer, with the URL in its text.
  const onLinkedIn = () =>
    handoffShare('linkedin', url =>
      openComposer(
        `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(`${shareText(LINKEDIN_TEXT_MAX)}\n${url}`)}`
      )
    );

  const onCopy = async () => {
    const context = getContext();
    const operation = observeOperation('share', kind, entityId, undefined, context);
    try {
      await copyShareLink(shareLink('copy_link'), { ...context, space_id: spaceId });
      setToast(<span>{LINK_COPIED_COPY}</span>);
      operation.succeeded({ method: 'copy_link' });
    } catch {
      operation.failed('unavailable');
      setToast(<span>{COPY_LINK_FAILED_COPY}</span>);
    }
  };

  const onNativeShare = async () => {
    const link = shareLink('native_share');
    const context = getContext();
    const recordHandoff = observeShareLinkHandoff(link, { ...context, space_id: spaceId });
    const operation = observeOperation('share', kind, entityId, undefined, context);
    try {
      await navigator.share({ title: title.trim(), url: link.url });
      recordHandoff('composer_requested');
      operation.succeeded({ method: 'native_share' });
    } catch (error) {
      // Closing the system sheet is the reader changing their mind, not a failure (as the debate's video share).
      if (error instanceof DOMException && error.name === 'AbortError') return;
      operation.failed('unavailable');
    }
  };

  return (
    <Root open={open} onOpenChange={onOpenChange}>
      <Portal>
        <Overlay className="fixed inset-0 z-[1000] bg-text/20" />
        <Content
          aria-describedby={undefined}
          onCloseAutoFocus={event => {
            event.preventDefault();
            openerRef.current?.focus();
          }}
          className="fixed top-1/2 left-1/2 z-[1001] -translate-x-1/2 -translate-y-1/2 focus:outline-hidden"
        >
          <div className="flex min-h-[142px] w-[316px] max-w-[calc(100vw-2rem)] flex-col rounded-xl bg-white px-6 py-5 shadow-card">
            <div className="relative flex items-center justify-center">
              <Title className="m-0 text-[22.4px] leading-[21px] font-medium tracking-[-0.672px] text-[#212B2E]">
                Share
              </Title>
              <button
                type="button"
                aria-label="Close"
                onClick={() => onOpenChange(false)}
                className="absolute right-0 grid size-4 place-items-center text-grey-04 transition-colors hover:text-text"
              >
                <Close />
              </button>
            </div>
            <div className="mt-5 flex justify-center gap-4">
              <ShareAction label="Reddit" ariaLabel="Share on Reddit" onClick={onReddit} tile={<Reddit />} />
              <ShareAction label="X" ariaLabel="Share on X" onClick={onX} tile={<XTile />} />
              <ShareAction label="Linkedin" ariaLabel="Share on LinkedIn" onClick={onLinkedIn} tile={<LinkedIn />} />
              <ShareAction
                label={COPY_LINK_LABEL}
                ariaLabel={COPY_LINK_LABEL}
                onClick={onCopy}
                tile={<GlyphTile icon={<Link />} />}
              />
              {canShareNatively && (
                <ShareAction
                  label="More"
                  ariaLabel={`Share this ${kind} another way`}
                  onClick={onNativeShare}
                  tile={<GlyphTile icon={<Upload />} />}
                />
              )}
            </div>
          </div>
        </Content>
      </Portal>
    </Root>
  );
}

// The debate sheet's rows, drawn the same way. Copied rather than shared while that sheet has open
// edits against it (#3184, #3260); one Backlog ticket folds the two together.
function ShareAction({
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
    <div className="flex w-10 flex-col items-center gap-1.5">
      <button
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        className="grid size-10 shrink-0 place-items-center rounded-full transition-transform hover:scale-[1.06]"
      >
        {tile}
      </button>
      <span className="w-full text-center text-[11px] leading-tight text-grey-04">{label}</span>
    </div>
  );
}

function XTile() {
  return (
    <span className="grid size-10 place-items-center rounded-full bg-black text-white">
      <XIcon />
    </span>
  );
}

function GlyphTile({ icon }: { icon: React.ReactNode }) {
  return <span className="grid size-10 place-items-center rounded-full bg-divider text-text">{icon}</span>;
}
