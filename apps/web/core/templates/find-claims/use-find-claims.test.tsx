import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BuiltTemplateAdd } from '../adapters/template-add-edits';
import type { TemplateAddResult } from '../models';
import type { ClaimDraftView } from './types';
import { useFindClaims } from './use-find-claims';

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  signIn: vi.fn(),
  auth: { authenticated: true, state: 'ready_to_write', address: '0xA' as string | null },
}));
vi.mock('~/core/analytics', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/analytics')>()),
  capture: mocks.capture,
}));
vi.mock('~/core/wallet/auth-hooks', () => ({ usePrivy: () => ({ authenticated: mocks.auth.authenticated }) }));
vi.mock('~/core/wallet/account-readiness', () => ({ useAccountReadiness: () => mocks.auth }));
vi.mock('~/core/hooks/use-privy-sign-in', () => ({ usePrivySignIn: () => mocks.signIn }));

const PAGE = 'a'.repeat(32);
const SPACE = 'b'.repeat(32);
const link = { id: 'e'.repeat(32), entityId: 'f'.repeat(32) };
const claim = (n: string) => ({
  id: n.repeat(32),
  name: `Claim ${n}`,
  values: [],
  relations: [],
  typeLink: link,
  pageLink: link,
  sourceLink: link,
});
const draft = (over: Partial<ClaimDraftView> = {}): ClaimDraftView => ({
  id: 'd'.repeat(32),
  pageId: PAGE,
  sourceId: 'c'.repeat(32),
  sourceName: 'Source',
  url: 'https://news.example/a',
  status: 'ready',
  startedAt: 0,
  outcomeSeen: true,
  claims: [claim('1'), claim('2')],
  ...over,
});
const source = { id: 'c'.repeat(32), name: 'Source', url: 'https://news.example/a' };

let listed: ClaimDraftView[] = [];
let replies: Record<string, { status: number; body: unknown }> = {};
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (!init?.method) return Response.json({ drafts: listed });
  const { action = 'start' } = JSON.parse(String(init.body)) as { action?: string };
  const { status, body } = replies[action] ?? { status: 200, body: {} };
  return Response.json(body, { status });
});
const sent = () =>
  fetchMock.mock.calls.flatMap(([url, init]) => (init?.method ? [[url, JSON.parse(String(init.body))]] : []));
const outcomes = () =>
  mocks.capture.mock.calls
    .filter(([event, props]) => event === 'action_completed' && props.action_kind === 'find_claims')
    .map(([, props]) => [props.outcome, props.mutation_kind, props.item_count, props.add_kind]);

const publishBuilt = vi.fn<(added: BuiltTemplateAdd) => Promise<TemplateAddResult>>();

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderHook(() => useFindClaims({ pageId: PAGE, pageSpaceId: SPACE, enabled: true, publishBuilt })!, {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

beforeEach(() => {
  listed = [];
  replies = {};
  Object.assign(mocks.auth, { authenticated: true, state: 'ready_to_write', address: '0xA' });
  mocks.capture.mockReset();
  mocks.signIn.mockReset();
  publishBuilt.mockReset();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('useFindClaims', () => {
  it('signed out, asks to sign in and starts nothing', async () => {
    Object.assign(mocks.auth, { authenticated: false, state: 'signed_out', address: null });
    const { result } = setup();
    await act(async () => void (await result.current.start(source)));
    expect(mocks.signIn).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starting shows the draft working and records it', async () => {
    replies.start = { status: 202, body: { draft: draft({ status: 'working', claims: [] }) } };
    const { result } = setup();
    await act(async () => void (await result.current.start(source)));
    await waitFor(() => expect(result.current.drafts).toMatchObject([{ status: 'working' }]));
    expect(outcomes()).toEqual([['succeeded', 'started', undefined, 'found_claims']]);
  });

  it('a refusal is shown and recorded as failed', async () => {
    replies.start = { status: 429, body: { error: 'Limit reached.' } };
    const { result } = setup();
    let answer: unknown;
    await act(async () => void (answer = await result.current.start(source)));
    expect(answer).toEqual({ error: 'Limit reached.' });
    expect(outcomes()).toEqual([['failed', undefined, undefined, 'found_claims']]);
  });

  it.each([
    ['ready', ['succeeded', 'ready', 2, 'found_claims']],
    ['failed', ['failed', undefined, undefined, 'found_claims']],
  ] as const)('a draft found %s on return reports it once', async (status, expected) => {
    listed = [draft({ status, outcomeSeen: false })];
    replies.seen = { status: 200, body: { first: true } };
    setup();
    await waitFor(() => expect(outcomes()).toEqual([expected]));
    expect(sent()).toHaveLength(1);
  });

  it('an outcome another page reported is not reported again', async () => {
    listed = [draft({ outcomeSeen: false })];
    replies.seen = { status: 200, body: { first: false } };
    setup();
    await waitFor(() => expect(sent()).toHaveLength(1));
    await act(async () => {});
    expect(outcomes()).toEqual([]);
  });

  it('publishes the ticked claims through publishBuilt, then marks the draft published', async () => {
    listed = [draft()];
    replies.published = { status: 200, body: {} };
    publishBuilt.mockResolvedValue({ ok: true, id: '1'.repeat(32), spaceId: SPACE });
    const { result } = setup();
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    await act(async () => void (await result.current.publish(listed[0]!, [claim('2')], {})));

    const added = publishBuilt.mock.calls[0]![0];
    expect(added).toMatchObject({ kind: 'found_claims', surface: 'find_claims', quiet: true });
    const owner = { entityId: PAGE, entityName: 'Page', ownerKind: 'topic' as const, spaceId: SPACE };
    expect(added.build!(SPACE, owner)!.entityIds).toEqual(['2'.repeat(32)]);
    expect(sent()).toEqual([[`/api/templates/claim-drafts/${'d'.repeat(32)}`, { action: 'published', count: 1 }]]);
    await waitFor(() => expect(result.current.drafts).toMatchObject([{ status: 'published', publishedCount: 1 }]));
  });

  it('sends the space of the card it starts from', async () => {
    replies.start = { status: 202, body: { draft: draft({ status: 'working', claims: [] }) } };
    const { result } = setup();
    await act(async () => void (await result.current.start({ ...source, spaceId: '9'.repeat(32) })));
    expect(sent()[0]![1]).toMatchObject({ sourceSpaceId: '9'.repeat(32) });
  });

  it.each([
    ['of the draft, with no card', '8', undefined, '8'],
    ['of the draft over the card', '8', '9', '8'],
    ['of the card, for a draft with none', undefined, '9', '9'],
  ])("the claims' Sources link names the space %s", async (_, stored, card, expected) => {
    listed = [draft({ sourceSpaceId: stored?.repeat(32) })];
    publishBuilt.mockResolvedValue({ ok: false, error: 'x' });
    const { result } = setup();
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    await act(async () => void (await result.current.publish(listed[0]!, [claim('1')], { spaceId: card?.repeat(32) })));
    const owner = { entityId: PAGE, entityName: 'Page', ownerKind: 'topic' as const, spaceId: SPACE };
    const { relations } = publishBuilt.mock.calls[0]![0].build!(SPACE, owner)!;
    const link = relations.find(relation => relation.toEntity.id === source.id)!;
    expect(link.toSpaceId).toBe(expected.repeat(32));
  });

  it('a publish that fails leaves the draft ready', async () => {
    listed = [draft()];
    publishBuilt.mockResolvedValue({ ok: false, error: 'Rejected.' });
    const { result } = setup();
    await waitFor(() => expect(result.current.drafts).toHaveLength(1));
    let answer: unknown;
    await act(async () => void (answer = await result.current.publish(listed[0]!, [claim('1')], {})));
    expect(answer).toEqual({ error: 'Rejected.' });
    expect(sent()).toEqual([]);
    expect(result.current.drafts).toMatchObject([{ status: 'ready' }]);
  });
});
