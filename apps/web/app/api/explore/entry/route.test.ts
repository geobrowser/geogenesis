import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DEBATE_TYPE_ID } from '~/core/debates/ontology';

import { GET } from './route';

const mocks = vi.hoisted(() => ({
  debatesApp: false,
  linkedDebate: vi.fn(),
  context: vi.fn(),
  feed: vi.fn(),
  playable: vi.fn(),
  spaces: vi.fn(),
  ids: vi.fn(),
}));
vi.mock('~/core/explore/resolve-explore-feed-request-context', () => ({
  resolveExploreFeedRequestContext: mocks.context,
}));
vi.mock('~/core/explore/fetch-explore-feed', () => ({
  fetchExploreFeed: mocks.feed,
  debateHasProcessedVideo: mocks.playable,
  exploreBrowseSpaceIds: mocks.spaces,
}));

vi.mock('~/core/explore/fetch-explore-entry-ids', () => ({ fetchExploreEntryIds: mocks.ids }));
vi.mock('~/core/debates/server/debate-link', () => ({ fetchLinkedDebate: mocks.linkedDebate }));
vi.mock('~/core/environment/app-variant', async importOriginal => ({
  ...(await importOriginal<object>()),
  get IS_DEBATES_APP() {
    return mocks.debatesApp;
  },
}));

const ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const DEBATE = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const SPACE = 'cccccccccccccccccccccccccccccccc';
const claim = { entityId: ID, types: [] };
const debate = { entityId: DEBATE, types: [{ id: DEBATE_TYPE_ID }] };
const request = (id = ID) => new Request(`https://www.geobrowser.io/api/explore/entry?entityId=${id}`);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.debatesApp = false;
  mocks.context.mockResolvedValue({
    browse: { featured: [] },
    memberOrEditorSpaceIds: ['member'],
    personalMemberSpaceId: 'personal',
    walletAddress: null,
  });
  mocks.feed.mockResolvedValue({ items: [claim, debate] });
  mocks.playable.mockResolvedValue(true);
  mocks.spaces.mockReturnValue([SPACE]);
  mocks.ids.mockResolvedValue([ID, DEBATE]);
});
describe('selected Explore entry', () => {
  it('rejects invalid ids before querying the graph', async () => {
    expect((await GET(request('bad'))).status).toBe(400);
    expect(mocks.feed).not.toHaveBeenCalled();
  });
  it('finds a playable debate for a claim using the viewer’s normal space scope', async () => {
    const response = await GET(request());
    expect(await response.json()).toEqual({ item: debate });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.ids).toHaveBeenCalledWith(ID, [SPACE]);
    expect(mocks.feed).toHaveBeenCalledWith(
      expect.objectContaining({
        browse: { featured: [] },
        memberOrEditorSpaceIds: ['member'],
        viewerMemberSpaceId: 'personal',
        spaceFilterIds: null,
        time: 'all',
        entityFilter: { id: { in: [ID, DEBATE] } },
      })
    );
  });
  it('preserves the selected debate when it is playable', async () => {
    const selected = { ...debate, entityId: ID };
    mocks.feed.mockResolvedValue({ items: [debate, selected] });
    expect(await (await GET(request())).json()).toEqual({ item: selected });
  });
  it('falls back to the claim when its debates have no processed media', async () => {
    mocks.playable.mockResolvedValue(false);
    expect(await (await GET(request())).json()).toEqual({ item: claim });
  });
  it('does not synthesize a card for an unavailable entity', async () => {
    mocks.feed.mockResolvedValue({ items: [] });
    expect(await (await GET(request())).json()).toEqual({ item: null });
  });
  it('finds a playable debate after six unavailable related debates', async () => {
    const related = Array.from({ length: 7 }, (_, index) => ({ ...debate, entityId: String(index).padStart(32, '0') }));
    mocks.feed.mockResolvedValue({ items: [claim, ...related] });
    mocks.playable.mockImplementation(async (id: string) => id === related[6].entityId);
    expect(await (await GET(request())).json()).toEqual({ item: related[6] });
  });
  it('looks up the selected claim directly when newer debates fill the first page', async () => {
    const related = Array.from({ length: 22 }, (_, index) => ({
      ...debate,
      entityId: String(index).padStart(32, '0'),
    }));
    mocks.feed.mockResolvedValueOnce({ items: related }).mockResolvedValueOnce({ items: [claim] });
    mocks.playable.mockResolvedValue(false);
    expect(await (await GET(request())).json()).toEqual({ item: claim });
    expect(mocks.feed).toHaveBeenLastCalledWith(
      expect.objectContaining({
        browse: { featured: [] },
        spaceFilterIds: null,
        viewerMemberSpaceId: 'personal',
        entityFilter: { id: { is: ID } },
      })
    );
  });
  it('returns a retryable failure when the graph cannot be read', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.feed.mockRejectedValue(new Error('unavailable'));
    expect((await GET(request())).status).toBe(503);
    log.mockRestore();
  });
});

describe('a debate this reader’s Explore has no card for', () => {
  const DEBATE_ID = '01a13b2c93b4702384da0926a56c265a';
  const ask = () => GET(request(DEBATE_ID));
  beforeEach(() => {
    mocks.feed.mockResolvedValue({ items: [] });
    mocks.linkedDebate.mockResolvedValue({ spaces: [SPACE] });
  });

  it('names the debate’s own page in the debates app, and changes nothing in Genesis', async () => {
    expect(await (await ask()).json()).toEqual({ item: null });
    expect(mocks.linkedDebate).not.toHaveBeenCalled();
    mocks.debatesApp = true;
    expect(await (await ask()).json()).toEqual({ item: null, page: `/space/${SPACE}/${DEBATE_ID}` });
  });
  it('asks nothing more when there is a card', async () => {
    mocks.debatesApp = true;
    const card = { ...claim, entityId: DEBATE_ID };
    mocks.feed.mockResolvedValue({ items: [card] });
    mocks.playable.mockResolvedValue(false);
    expect(await (await ask()).json()).toEqual({ item: card });
    expect(mocks.linkedDebate).not.toHaveBeenCalled();
  });
  it('names no page for an id that is not a visible debate, or has no space', async () => {
    mocks.debatesApp = true;
    for (const debate of [null, { spaces: [] }]) {
      mocks.linkedDebate.mockResolvedValue(debate);
      expect(await (await ask()).json()).toEqual({ item: null });
    }
  });
  it('answers no card and no page, not a failure, when the lookup fails', async () => {
    mocks.debatesApp = true;
    mocks.linkedDebate.mockRejectedValue(new Error('offline'));
    const response = await ask();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ item: null });
  });
  it('asks nothing about an id that cannot be a debate', async () => {
    mocks.debatesApp = true;
    expect(await (await GET(request())).json()).toEqual({ item: null });
    expect(mocks.linkedDebate).not.toHaveBeenCalled();
  });
});
