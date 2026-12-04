import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A plain function rather than a `vi.fn()`: a spy records a thrown result, and with a `beforeEach`
 * registered in the file vitest reports that recorded throw as a failure of the test that caused
 * it — even though the code under test catches it, which is the whole point here.
 */
const state = vi.hoisted(() => ({ sidebar: null as null | (() => unknown) }));

const cookieJar = vi.hoisted(() => ({ read: vi.fn((): { value: string } | undefined => undefined) }));

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => cookieJar.read() }) }));
vi.mock('~/core/browse/fetch-browse-sidebar-data', () => ({
  fetchBrowseSidebarData: async () => state.sidebar!(),
}));
vi.mock('~/core/browse/resolve-member-space-from-wallet', () => ({
  resolveMemberSpaceFromWalletSafe: async () => {
    memberLookups.count += 1;
    return 'member-space';
  },
}));
const CANONICAL = vi.hoisted(() => [{ id: 'canonical-space', name: 'Canonical', image: null }]);
vi.mock('~/core/explore/canonical-feed-spaces', () => ({
  canonicalFeedSpaceRows: async () => CANONICAL,
}));
vi.mock('~/app/home/governance-home-space-ids', () => ({
  getGovernanceHomeSpaceContext: async () => membership.read(),
}));

const memberLookups = { count: 0 };
const membership = vi.hoisted(() => ({
  read: async (): Promise<{ editorIds: string[]; myProposalSpaceIds: string[] }> => ({
    editorIds: [],
    myProposalSpaceIds: [],
  }),
}));
const defaultMembership = membership.read;

const { resolveExploreFeedRequestContext } = await import('./resolve-explore-feed-request-context');
const { signWalletSession } = await import('~/core/auth/server/wallet-session');

const WALLET = '0x' + '1'.repeat(40);
const SESSION = { value: signWalletSession(WALLET)! };

beforeEach(() => {
  state.sidebar = null;
  memberLookups.count = 0;
  membership.read = defaultMembership;
  cookieJar.read.mockReset();
  cookieJar.read.mockReturnValue(undefined);
});

/**
 * The fallback this resolver reaches for when it cannot read the sidebar at all.
 *
 * It has to stay distinguishable from a reader who genuinely sees nothing, because signed out the
 * two are the same empty `featured` array — and `fetchExploreFeed` decides whether an empty feed is
 * an honest answer by asking exactly that. Without the flag, a sidebar outage reached the reader as
 * "No entities match these filters yet", the same way a shed Featured traversal used to.
 */
describe('the browse fallback', () => {
  it('reports the visible scope as unresolved when the sidebar could not be read', async () => {
    state.sidebar = () => {
      throw new Error('graph down');
    };

    const { browse } = await resolveExploreFeedRequestContext();

    expect(browse.featured).toEqual([]);
    expect(browse.featuredError).toBe(true);
  });

  it('leaves a sidebar with Featured spaces alone', async () => {
    const featured = [{ id: 'featured-space', name: 'Featured', image: null }];
    state.sidebar = () => ({ featured, editorOf: [], memberOf: [], documentationImage: null, personalSpaceId: null });

    const { browse } = await resolveExploreFeedRequestContext();

    expect(browse.featured).toEqual(featured);
    expect(browse.featuredError).toBeFalsy();
  });
});

// GEO-3953: Root's Featured topics were all untagged, and the signed-out feed went empty.
describe('a walk that found no Featured spaces', () => {
  it('scopes the feed to the canonical spaces instead', async () => {
    state.sidebar = () => ({
      featured: [],
      editorOf: [],
      memberOf: [],
      documentationImage: null,
      personalSpaceId: null,
    });

    const { browse } = await resolveExploreFeedRequestContext();

    expect(browse.featured).toEqual(CANONICAL);
    expect(browse.featuredError).toBeFalsy();
  });

  it('leaves a failed walk failed, so the route can still answer 503', async () => {
    state.sidebar = () => ({
      featured: [],
      editorOf: [],
      memberOf: [],
      documentationImage: null,
      personalSpaceId: null,
      featuredError: true,
    });

    const { browse } = await resolveExploreFeedRequestContext();

    expect(browse.featured).toEqual([]);
    expect(browse.featuredError).toBe(true);
  });
});

// The CDN keys on the URL and ignores cookies, so the cacheable feed page must not depend on them.
describe('the anonymous request', () => {
  const sidebar = () => ({ featured: [], editorOf: [], memberOf: [], documentationImage: null, personalSpaceId: null });

  it('reads the wallet session by default', async () => {
    cookieJar.read.mockReturnValue(SESSION);
    state.sidebar = sidebar;

    const context = await resolveExploreFeedRequestContext();

    expect(context.walletAddress).toBe(WALLET);
    expect(context.personalMemberSpaceId).toBe('member-space');
  });

  it('treats a bare-address cookie as signed out', async () => {
    cookieJar.read.mockReturnValue({ value: WALLET });
    state.sidebar = sidebar;

    const context = await resolveExploreFeedRequestContext();

    expect(memberLookups.count).toBe(0);
    expect(context).toMatchObject({ walletAddress: null, personalMemberSpaceId: null });
  });

  it('ignores the cookie jar entirely', async () => {
    cookieJar.read.mockReturnValue(SESSION);
    state.sidebar = sidebar;

    const context = await resolveExploreFeedRequestContext(undefined, { anonymous: true });

    expect(cookieJar.read).not.toHaveBeenCalled();
    expect(memberLookups.count).toBe(0);
    expect(context).toMatchObject({ walletAddress: null, personalMemberSpaceId: null, memberOrEditorSpaceIds: [] });
  });
});

describe('a signed-in request', () => {
  const sidebar = () => ({ featured: [], editorOf: [], memberOf: [], documentationImage: null, personalSpaceId: null });

  beforeEach(() => {
    cookieJar.read.mockReturnValue(SESSION);
  });

  it('reads membership and the sidebar side by side, not one after the other', async () => {
    const started: string[] = [];
    let releaseMembership!: () => void;
    membership.read = () => {
      started.push('membership');
      return new Promise(
        resolve => (releaseMembership = () => resolve({ editorIds: ['editor-space'], myProposalSpaceIds: [] }))
      );
    };
    state.sidebar = () => {
      started.push('sidebar');
      return sidebar();
    };

    const pending = resolveExploreFeedRequestContext();
    await vi.waitFor(() => expect(started).toEqual(['membership', 'sidebar']));
    releaseMembership();

    expect((await pending).memberOrEditorSpaceIds).toEqual(['editor-space', 'member-space']);
  });

  it('still scopes the reader to their own space when the membership read fails', async () => {
    membership.read = async () => {
      throw new Error('graph down');
    };
    state.sidebar = sidebar;

    const context = await resolveExploreFeedRequestContext();

    expect(context.memberOrEditorSpaceIds).toEqual(['member-space']);
    expect(context.browse.featuredError).toBeFalsy();
  });
});
