'use client';

import * as React from 'react';

import cx from 'classnames';
import Link from 'next/link';

import { useNearViewport } from '~/core/hooks/use-near-viewport';
import { sourcesIngestionLink } from '~/core/templates/adapters/source-ingestion-links';
import { useLiveEntityActions } from '~/core/templates/adapters/use-live-entity-actions';
import type { ClaimTopicPillModel, EntityLinkRowModel } from '~/core/templates/models';
import { resolveTemplateImageUrl } from '~/core/templates/ontology';
import { RichMediaCard } from '~/core/templates/primitives/related-list-section';
import { AddSourcePopover, SourceAddRows, useSourceAdds } from '~/core/templates/primitives/source-add';
import { TEMPLATE_ACTIONS } from '~/core/templates/template-actions';
import type { Entity } from '~/core/types';
import { usePrivy } from '~/core/wallet/auth-hooks';

import { PANEL_INSET_CLASS } from './claim-argument-row';
import { useClaimPageSections } from './use-claim-page-sections';

/** The section headings below the debate, as Related debates (`RecentDebatesGallery`) draws its own. */
export const CLAIM_PAGE_SECTION_HEADING_CLASS = 'm-0 text-mediumTitle font-semibold text-text';

/** Topic chips shown before "+N" (`TopicImagePills`' cap on the claim template). */
export const VISIBLE_TOPICS = 9;

/** Source cards shown, as More claims shows six. */
export const MAX_SOURCES = 6;

/**
 * How long a section waits for the ones above it once the reader is near. A read that never answers
 * (the GraphQL client has no deadline of its own) would otherwise hold every section below it back
 * for good; past this, each section draws as soon as its own data is in.
 */
export const SECTIONS_SETTLE_DEADLINE_MS = 8_000;

/**
 * What current Geo's claim page shows below its debates, on the redesigned claim page (GEO-3993):
 * Topics, Sources, More claims in this topic, in that order. Nothing is fetched until the reader
 * scrolls near (`useNearViewport`), and a section with nothing in it is left out — except Sources
 * for a signed-in reader, who gets the "+ Add source" control to start it.
 *
 * Sections appear in order: one is drawn only once those above it have settled, so a late section
 * is only ever appended and never pushes down one already drawn. Settled stays settled for the
 * claim: a refetch (adding a source changes the hydration read's key) never takes a drawn section
 * away, with its add-in-progress rows. A section still waiting after `SECTIONS_SETTLE_DEADLINE_MS`
 * stops waiting for the ones above it. The same holds for what the page draws above them all
 * (`aboveSettled`: Related debates): nothing is drawn until it has settled, or the deadline passes.
 *
 * The root has no box of its own (no padding): while it is empty it is 0 tall, so a section that
 * arrives above it moves nothing on screen.
 */
export function ClaimPageSections({
  claimId,
  spaceId,
  aboveSettled = true,
  className,
}: {
  claimId: string;
  spaceId: string;
  /** False while something above these sections may still appear (Related debates). */
  aboveSettled?: boolean;
  className?: string;
}) {
  const { ref, nearViewport } = useNearViewport({ rootMargin: '800px' });
  const data = useClaimPageSections({ claimId, spaceId, enabled: nearViewport });
  const { ready, authenticated } = usePrivy();
  const signedIn = ready && authenticated;

  const topicsSettled = useSettledLatch(data.topicsSettled, claimId);
  const sourcesSettled = useSettledLatch(data.sourcesSettled, claimId);
  const moreClaimsSettled = useSettledLatch(data.moreClaimsSettled, claimId);
  const stopWaiting = useDeadlinePassed(nearViewport, SECTIONS_SETTLE_DEADLINE_MS, claimId);

  const aboveReady = useSettledLatch(aboveSettled, claimId) || stopWaiting;
  const showTopics = aboveReady && topicsSettled && data.topics.length > 0;
  const showSources =
    aboveReady && sourcesSettled && (topicsSettled || stopWaiting) && (data.sources.length > 0 || signedIn);
  const showMoreClaims =
    aboveReady && moreClaimsSettled && ((topicsSettled && sourcesSettled) || stopWaiting) && data.moreClaims.length > 0;
  const hasAny = showTopics || showSources || showMoreClaims;

  return (
    <div ref={ref} data-claim-page-sections="" className={className}>
      {hasAny ? (
        <div className="flex flex-col gap-10 pt-8 @max-[840px]/claimpage:gap-8 @max-[840px]/claimpage:pt-6">
          {showTopics ? <ClaimTopicsSection topics={data.topics} /> : null}
          {showSources ? (
            <ClaimSourcesSection claimId={claimId} spaceId={spaceId} entity={data.entity} items={data.sources} />
          ) : null}
          {showMoreClaims ? <MoreClaimsSection items={data.moreClaims} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** `settled`, held true for `key` once it has been true. */
function useSettledLatch(settled: boolean, key: string): boolean {
  // Latched from the first render when it starts settled, so that costs no second render.
  const [latchedFor, setLatchedFor] = React.useState<string | null>(() => (settled ? key : null));
  if (settled && latchedFor !== key) setLatchedFor(key);
  return settled || latchedFor === key;
}

/** True once `ms` has passed with `running` on, for `key`. */
function useDeadlinePassed(running: boolean, ms: number, key: string): boolean {
  const [passedFor, setPassedFor] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setPassedFor(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms, running]);
  return passedFor === key;
}

function SectionHeading({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className={CLAIM_PAGE_SECTION_HEADING_CLASS}>
      {children}
    </h2>
  );
}

function ClaimTopicsSection({ topics }: { topics: readonly ClaimTopicPillModel[] }) {
  const headingId = React.useId();
  const [expanded, setExpanded] = React.useState(false);
  const hidden = Math.max(0, topics.length - VISIBLE_TOPICS);
  const visible = expanded ? topics : topics.slice(0, VISIBLE_TOPICS);

  return (
    <section aria-labelledby={headingId} data-claim-page-section="topics" className="flex flex-col gap-3.5">
      <SectionHeading id={headingId}>Topics</SectionHeading>
      <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
        {visible.map(topic => (
          <li key={topic.id} className="max-w-full min-w-0">
            <ClaimTopicChip topic={topic} />
          </li>
        ))}
        {hidden > 0 ? (
          <li>
            <button
              type="button"
              aria-expanded={expanded}
              aria-label={expanded ? 'Show fewer topics' : `Show ${hidden} more ${hidden === 1 ? 'topic' : 'topics'}`}
              onClick={() => setExpanded(open => !open)}
              data-geo-analytics-label="Claim page topics more"
              data-geo-analytics-intent={expanded ? 'collapse_topics' : 'expand_topics'}
              className={cx(TOPIC_CHIP_CLASS, 'cursor-pointer px-4 text-[#595959]')}
            >
              {expanded ? 'Show less' : `+${hidden}`}
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  );
}

/**
 * The prototype's Trending topics chip (guest.css `.trend-chip`): 44px pill, 22px round avatar.
 * Explore's own copy lives in #3299's stack (`explore-trending-topics.module.css`); share one once
 * both reach master.
 */
const TOPIC_CHIP_CLASS =
  'inline-flex min-h-11 max-w-full items-center gap-2 rounded-full border border-[#ececec] bg-white text-[15px] font-medium tracking-[-0.15px] whitespace-nowrap text-[#202020] no-underline antialiased shadow-[0_2px_5px_#0000000c] transition-colors hover:border-[#d8d8d8] hover:bg-[#f8f8f8]';

export function ClaimTopicChip({ topic }: { topic: ClaimTopicPillModel }) {
  return (
    <Link
      href={topic.href ?? '#'}
      data-geo-analytics-label="Claim page topic"
      data-geo-analytics-intent="open_topic"
      className={cx(TOPIC_CHIP_CLASS, 'pr-4 pl-2.5')}
    >
      <TopicAvatar label={topic.label} imageUrl={topic.imageUrl} />
      <span className="min-w-0 truncate">{topic.label}</span>
    </Link>
  );
}

function TopicAvatar({ label, imageUrl }: { label: string; imageUrl?: string | null }) {
  const resolved = resolveTemplateImageUrl(imageUrl);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => setFailed(false), [resolved]);
  const showImage = Boolean(resolved) && !failed;

  return (
    <span
      aria-hidden
      className="relative grid size-[22px] shrink-0 place-items-center overflow-hidden rounded-full bg-[#f1f1f1] text-[12px] text-[#666]"
    >
      {label.trim()[0]?.toUpperCase() ?? ''}
      {showImage ? (
        <img
          src={resolved ?? undefined}
          alt=""
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
}

/** The redesign's card edge in place of the template's shadowed surface. */
const SOURCE_CARD_CLASS =
  'h-full rounded-[20px] border border-[#ececec] bg-white transition-colors hover:border-[#d8d8d8]';

/**
 * The claim's source cards (current Geo's, under the redesign's card edge) and its "+ Add source",
 * which publishes a Sources relation from the claim as the claim template's "+" does (GEO-3862).
 */
function ClaimSourcesSection({
  claimId,
  spaceId,
  entity,
  items,
}: {
  claimId: string;
  spaceId: string;
  entity: Entity | null;
  items: EntityLinkRowModel[];
}) {
  const headingId = React.useId();
  const entityName = entity?.name ?? '';
  const callbacks = useLiveEntityActions({ entityId: claimId, entityName, spaceId, entity, ownerKind: 'claim' });
  const link = React.useMemo(
    () => sourcesIngestionLink(claimId, entity?.name, spaceId),
    [claimId, entity?.name, spaceId]
  );
  const adds = useSourceAdds(items, callbacks, link);
  const cards = React.useMemo(
    () => (adds.addedItems.length > 0 ? [...adds.addedItems, ...items] : items).slice(0, MAX_SOURCES),
    [adds.addedItems, items]
  );

  return (
    <section aria-labelledby={headingId} data-claim-page-section="sources" className="flex flex-col gap-3.5">
      <div className="flex items-center justify-between gap-3">
        <SectionHeading id={headingId}>Sources</SectionHeading>
        {TEMPLATE_ACTIONS.addSource ? (
          <AddSourcePopover
            label="Add source"
            analyticsLabel="Claim page add source"
            adds={adds}
            triggerClassName="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-[#ececec] bg-white px-3.5 text-[14px] font-medium text-[#202020] transition-colors hover:border-[#d8d8d8] hover:bg-[#f8f8f8]"
          />
        ) : null}
      </div>
      <SourceAddRows adds={adds} />
      {cards.length > 0 ? (
        <ul className="m-0 grid list-none grid-cols-3 items-start gap-4 p-0 @max-[840px]/claimpage:grid-cols-2 @max-[560px]/claimpage:grid-cols-1">
          {cards.map(item => (
            <li key={item.id} className="min-w-0">
              <RichMediaCard item={item} className={SOURCE_CARD_CLASS} analyticsLabel="Claim page source" />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

/**
 * More claims in this topic, as rows of the Supporting / Opposing panel without its votes: the
 * claim's text and a one-line description, the whole row a link. Two columns split by the page's
 * center rule on a desktop, one from 840px down.
 */
function MoreClaimsSection({ items }: { items: readonly EntityLinkRowModel[] }) {
  const headingId = React.useId();
  return (
    <section aria-labelledby={headingId} data-claim-page-section="more-claims" className="flex flex-col gap-3.5">
      <SectionHeading id={headingId}>More claims in this topic</SectionHeading>
      <ul className="m-0 grid list-none grid-cols-2 overflow-hidden rounded-[20px] border border-[#ececec] p-0 @max-[840px]/claimpage:grid-cols-1">
        {items.map(item => (
          <li
            key={item.id}
            className={cx(
              'min-w-0 border-[#ececec] odd:border-r [&:nth-child(n+3)]:border-t',
              // `odd:` here too: `odd:border-r` outranks a bare container variant (its :nth-child adds specificity).
              '@max-[840px]/claimpage:odd:border-r-0 @max-[840px]/claimpage:[&:nth-child(n+2)]:border-t'
            )}
          >
            <Link
              href={item.href ?? '#'}
              data-geo-analytics-label="Claim page more claim"
              data-geo-analytics-intent="open_claim"
              className={cx(
                'flex h-full flex-col gap-1 py-6 text-[#151515] no-underline transition-colors hover:bg-[#f8f8f8] @max-[840px]/claimpage:py-5',
                PANEL_INSET_CLASS
              )}
            >
              <span className="text-[16px] leading-[1.33] tracking-[-0.22px] [overflow-wrap:anywhere]">
                {item.title}
              </span>
              {item.meta ? (
                <span className="truncate text-[14px] leading-[1.4] text-[#595959]">{item.meta}</span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
