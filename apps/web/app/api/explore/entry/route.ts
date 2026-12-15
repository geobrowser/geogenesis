import { NextResponse } from 'next/server';

import { isGeoChatDebateId } from '~/core/debates/debate-removal';
import { isDebateEntity } from '~/core/debates/is-debate-entity';
import { fetchLinkedDebate } from '~/core/debates/server/debate-link';
import { IS_DEBATES_APP } from '~/core/environment/app-variant';
import { fetchExploreEntryIds } from '~/core/explore/fetch-explore-entry-ids';
import { debateHasProcessedVideo, exploreBrowseSpaceIds, fetchExploreFeed } from '~/core/explore/fetch-explore-feed';
import { leadWithPlayableDebate } from '~/core/explore/lead-with-playable-debate';
import { resolveExploreFeedRequestContext } from '~/core/explore/resolve-explore-feed-request-context';
import { normId } from '~/core/utils/norm-id';
import { NavUtils } from '~/core/utils/utils';

const DEBATE_PAGE_TIMEOUT_MS = 2_500;

/**
 * A debate in a space this reader's Explore doesn't cover has no card here, but its link still opens
 * it. Only version 7 ids can be debates; a failed lookup leaves the reader on Explore.
 */
async function linkedDebatePage(id: string): Promise<string | undefined> {
  if (!isGeoChatDebateId(id)) return undefined;
  const debate = await fetchLinkedDebate(id, AbortSignal.timeout(DEBATE_PAGE_TIMEOUT_MS)).catch(() => null);
  return debate?.spaces[0] ? NavUtils.toEntity(debate.spaces[0], id) : undefined;
}

/** An explicit marketing selection, independent of ranking, paging and seen demotion. */
export async function GET(request: Request) {
  const id = normId(new URL(request.url).searchParams.get('entityId') ?? '');
  const headers = { 'cache-control': 'private, no-store' };
  if (!/^[0-9a-f]{32}$/.test(id)) return NextResponse.json({ item: null }, { status: 400, headers });
  try {
    const context = await resolveExploreFeedRequestContext();
    const spaceIds = exploreBrowseSpaceIds(context.browse, null);
    const feedOptions = {
      ...context,
      sort: 'new' as const,
      time: 'all' as const,
      cursor: null,
      spaceFilterIds: null,
      viewerMemberSpaceId: context.personalMemberSpaceId,
    };
    const result = await fetchExploreFeed({
      ...feedOptions,
      entityFilter: { id: { in: await fetchExploreEntryIds(id, spaceIds) } },
    });
    // Claim cards lead with a playable debate about that claim, with the claim itself as fallback.
    const playable: typeof result.items = [];
    await leadWithPlayableDebate(result.items, {
      isDebate: item => isDebateEntity(item.types),
      isPlayable: (item, signal) => debateHasProcessedVideo(item.entityId, signal),
      onPlayable: items => playable.push(...items),
      // This is a bounded page of related debates, not a ranked-feed lead shortlist.
      candidates: result.items.length,
    });
    let item: (typeof result.items)[number] | null =
      playable.find(item => normId(item.entityId) === id) ??
      playable[0] ??
      result.items.find(item => normId(item.entityId) === id) ??
      null;
    if (!item && result.items.length > 0) {
      // Newer related debates can push the selected claim beyond this page.
      const selected = await fetchExploreFeed({ ...feedOptions, entityFilter: { id: { is: id } } });
      item = selected.items.find(item => normId(item.entityId) === id) ?? null;
    }
    const page = IS_DEBATES_APP && !item ? await linkedDebatePage(id) : undefined;
    return NextResponse.json(page ? { item, page } : { item }, { headers });
  } catch (error) {
    console.error('explore entry', error);
    return NextResponse.json({ item: null }, { status: 503, headers });
  }
}
