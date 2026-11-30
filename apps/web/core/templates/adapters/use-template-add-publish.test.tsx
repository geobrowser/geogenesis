import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, renderHook } from '@testing-library/react';

import * as React from 'react';

import { Effect } from 'effect';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { registerPageTemplate } from '~/core/action-context';
import { pendingActionsAtom } from '~/core/state/pending-actions';

import type { TemplateAddResult } from '../models';
import { TEMPLATE_ONTOLOGY } from '../ontology';
import { topicCoverageIngestionLink } from './source-ingestion-links';
import type { TemplateAddOwner } from './template-add-edits';
import { parseTemplateAddIntent, useTemplateAddPublish } from './use-template-add-publish';

const auth = vi.hoisted(() => ({ authenticated: true, resolving: false, promptSignIn: vi.fn() }));
const account = vi.hoisted(() => ({
  personalSpaceId: null as string | null,
  isRegistered: false,
  isLoading: false,
  isSetupPending: false,
  address: '0x1111111111111111111111111111111111111111' as string | null,
}));
const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  ensure: vi.fn(),
  tx: vi.fn(),
  makeProposal: vi.fn(),
  dispatch: vi.fn(),
  store: { setValues: vi.fn(), setRelations: vi.fn(), setAsPublished: vi.fn() },
  capture: vi.fn(),
}));

vi.mock('~/core/analytics', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/analytics')>()),
  capture: mocks.capture,
}));

vi.mock('~/core/wallet/auth-hooks', () => ({
  usePrivy: () => ({ authenticated: auth.authenticated, ready: true }),
}));
vi.mock('~/core/wallet/account-readiness', () => ({
  useAccountReadiness: () => ({ state: 'ready', address: account.address }),
  publishedAccountAddress: () => account.address,
  publishedSigningAccount: () => null,
  waitForSigningAccount: vi.fn(),
  SignedOutBeforeWriteError: class extends Error {},
  SigningAccountFailedError: class extends Error {},
}));
vi.mock('~/core/hooks/use-auth-resolving', () => ({ useAuthResolving: () => auth.resolving }));
vi.mock('~/core/hooks/use-privy-sign-in', () => ({ usePrivySignIn: () => auth.promptSignIn }));
vi.mock('~/core/hooks/use-personal-space-id', () => ({
  personalSpaceIdQueryKey: (address: string | null | undefined) => ['personal-space-id', address?.toLowerCase()],
  usePersonalSpaceId: () => ({
    personalSpaceId: account.personalSpaceId,
    isRegistered: account.isRegistered,
    isLoading: account.isLoading,
  }),
}));
vi.mock('~/core/state/pending-personal-space', () => ({
  usePendingPersonalSpace: () => ({ isPending: account.isSetupPending, topicId: null }),
}));
vi.mock('~/core/hooks/use-smart-account-transaction', () => ({ useSmartAccountTransaction: () => mocks.tx }));
vi.mock('~/core/access/space-access', () => ({ getSpaceAccessById: mocks.access }));
vi.mock('~/core/access/request-space-membership', () => ({ ensureSpaceMembership: mocks.ensure }));
vi.mock('~/core/hooks/use-publish', () => ({ usePublish: () => ({ makeProposal: mocks.makeProposal }) }));
vi.mock('~/core/sync/use-sync-engine', () => ({ useSyncEngine: () => ({ store: mocks.store }) }));
vi.mock('~/core/state/status-bar-store', () => ({ useStatusBar: () => ({ dispatch: mocks.dispatch }) }));

const source = vi.hoisted(() => ({ prepare: vi.fn() }));
vi.mock('../source-add/prepare-source', () => ({ prepareSource: source.prepare }));

const PAGE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PAGE_SPACE = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const PERSONAL_SPACE = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ADDRESS = '0x1111111111111111111111111111111111111111';
const OWNER: TemplateAddOwner = { entityId: PAGE, entityName: 'Gaza ceasefire', ownerKind: 'topic' };
const CLAIM = { kind: 'claim' as const, draft: { title: 'Aid entered on Monday', kind: 'fact' as const } };

function role(isEditor: boolean, isMember = isEditor) {
  mocks.access.mockReturnValue(Effect.succeed({ isEditor, isMember, canEdit: isEditor || isMember }));
}

/** The publish settles the way `usePublish` reports it: success or failure. */
function publishes(ok: boolean) {
  mocks.makeProposal.mockImplementation(async (args: { onSuccess?: () => void; onError?: () => void }) =>
    ok ? args.onSuccess?.() : args.onError?.()
  );
}

function renderPublisher() {
  const store = createStore();
  const queryClient = new QueryClient();
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <Provider store={store}>{children}</Provider>
    </QueryClientProvider>
  );
  const hook = renderHook(() => useTemplateAddPublish({ owner: OWNER, pageSpaceId: PAGE_SPACE }), { wrapper });
  return { ...hook, store, queryClient, invalidate };
}

beforeEach(() => {
  auth.authenticated = true;
  auth.resolving = false;
  auth.promptSignIn.mockReset();
  Object.assign(account, {
    personalSpaceId: PERSONAL_SPACE,
    isRegistered: true,
    isLoading: false,
    isSetupPending: false,
    address: ADDRESS,
  });
  mocks.access.mockReset();
  mocks.ensure.mockReset().mockResolvedValue(false);
  mocks.makeProposal.mockReset();
  mocks.dispatch.mockReset();
  mocks.capture.mockReset();
  Object.values(mocks.store).forEach(fn => fn.mockReset());
  role(true);
  publishes(true);
});
afterEach(cleanup);

describe('useTemplateAddPublish', () => {
  it("an editor's claim is written and published into the page's space, and the page's lists refetch", async () => {
    const { result, invalidate } = renderPublisher();

    let outcome: TemplateAddResult | undefined;
    await act(async () => {
      outcome = await result.current.add(CLAIM);
    });

    expect(outcome).toMatchObject({ ok: true, spaceId: PAGE_SPACE });
    const [args] = mocks.makeProposal.mock.calls[0]!;
    expect(args).toMatchObject({ spaceId: PAGE_SPACE, name: 'Add claim: Aid entered on Monday' });
    // Published from the edits alone; the local store (and so Review edits) never holds them.
    expect(mocks.store.setValues).not.toHaveBeenCalled();
    expect(mocks.store.setRelations).not.toHaveBeenCalled();
    expect(
      args.relations.some((r: { type: { id: string } }) => r.type.id === TEMPLATE_ONTOLOGY.TOPICS_PROPERTY_ID)
    ).toBe(true);
    expect(outcome?.ok && outcome.id).toBe(args.values[0].entity.id);
    expect(invalidate).toHaveBeenCalled();
    expect(auth.promptSignIn).not.toHaveBeenCalled();
  });

  it("a non-editor member's claim is published into their personal space", async () => {
    role(false, true);
    const { result } = renderPublisher();

    let outcome: TemplateAddResult | undefined;
    await act(async () => {
      outcome = await result.current.add(CLAIM);
    });

    expect(outcome).toMatchObject({ ok: true, spaceId: PERSONAL_SPACE });
    expect(mocks.makeProposal.mock.calls[0]![0]).toMatchObject({ spaceId: PERSONAL_SPACE });
    expect(
      mocks.makeProposal.mock.calls[0]![0].values.every((v: { spaceId: string }) => v.spaceId === PERSONAL_SPACE)
    ).toBe(true);
  });

  it('a failed publish writes nothing to the store, so nothing is left for Review edits', async () => {
    publishes(false);
    const { result } = renderPublisher();

    let outcome: TemplateAddResult | undefined;
    await act(async () => {
      outcome = await result.current.add({ kind: 'event', draft: { title: 'Ceasefire signed', when: '2026-11-18' } });
    });

    expect(outcome).toMatchObject({ ok: false });
    expect(mocks.makeProposal).toHaveBeenCalledTimes(1);
    expect(mocks.store.setValues).not.toHaveBeenCalled();
    expect(mocks.store.setRelations).not.toHaveBeenCalled();
  });

  it('nothing is written to the store, during the publish or after', async () => {
    let finish!: () => void;
    mocks.makeProposal.mockImplementation(
      (args: { onSuccess?: () => void }) =>
        new Promise<void>(resolve => (finish = () => (args.onSuccess?.(), resolve())))
    );
    const { result } = renderPublisher();

    let pending!: Promise<TemplateAddResult>;
    await act(async () => {
      pending = result.current.add(CLAIM);
    });
    await vi.waitFor(() => expect(mocks.makeProposal).toHaveBeenCalled());
    expect(mocks.store.setValues).not.toHaveBeenCalled();

    await act(async () => finish());
    await expect(pending).resolves.toMatchObject({ ok: true });
    expect(mocks.store.setValues).not.toHaveBeenCalled();
  });

  it('signed out, submitting asks for sign-in and queues the whole draft without publishing', async () => {
    auth.authenticated = false;
    Object.assign(account, { personalSpaceId: null, isRegistered: false, address: null });
    const { result, store } = renderPublisher();

    act(() => {
      void result.current.add(CLAIM);
    });

    expect(auth.promptSignIn).toHaveBeenCalledTimes(1);
    const queued = store.get(pendingActionsAtom);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ requires: 'personalSpace', survivesRedirect: true });
    expect(JSON.parse(queued[0]!.intent!)).toEqual(CLAIM);
    expect(mocks.makeProposal).not.toHaveBeenCalled();
    expect(mocks.store.setValues).not.toHaveBeenCalled();
  });

  it('signed out, the queued draft publishes once, into the right space, after sign-in', async () => {
    role(false, false);
    auth.authenticated = false;
    Object.assign(account, { personalSpaceId: null, isRegistered: false, address: null });
    const { result, rerender, store, queryClient } = renderPublisher();

    let outcome: TemplateAddResult | undefined;
    act(() => {
      void result.current.add(CLAIM).then(r => (outcome = r));
    });
    const [queued] = store.get(pendingActionsAtom);

    // They sign up: the account and its personal space arrive, and the queue replays the draft.
    auth.authenticated = true;
    Object.assign(account, { personalSpaceId: PERSONAL_SPACE, isRegistered: true, address: ADDRESS });
    queryClient.setQueryData(['personal-space-id', ADDRESS.toLowerCase()], {
      isRegistered: true,
      personalSpaceId: PERSONAL_SPACE,
      personalEntityId: null,
    });
    rerender();
    await act(async () => {
      await queued!.run();
    });

    expect(mocks.makeProposal).toHaveBeenCalledTimes(1);
    expect(mocks.makeProposal.mock.calls[0]![0]).toMatchObject({
      spaceId: PERSONAL_SPACE,
      name: 'Add claim: Aid entered on Monday',
    });
    expect(outcome).toMatchObject({ ok: true, spaceId: PERSONAL_SPACE });
  });

  it('signed out, an editor of the page publishes the queued draft into the page space', async () => {
    auth.authenticated = false;
    const { result, rerender, store } = renderPublisher();
    let outcome: TemplateAddResult | undefined;
    act(() => {
      void result.current.add(CLAIM).then(r => (outcome = r));
    });
    const [queued] = store.get(pendingActionsAtom);

    auth.authenticated = true;
    rerender();
    await act(async () => {
      await queued!.run();
    });
    expect(mocks.makeProposal).toHaveBeenCalledTimes(1);
    expect(outcome).toMatchObject({ ok: true, spaceId: PAGE_SPACE });
  });

  it('a dismissed sign-in withdraws the draft and puts it back in its form', async () => {
    auth.authenticated = false;
    const { result, store } = renderPublisher();
    const restore = vi.fn();

    let pending!: Promise<TemplateAddResult>;
    act(() => {
      result.current.holdAddDraft(restore);
      pending = result.current.add(CLAIM);
    });
    const onCancel = auth.promptSignIn.mock.calls[0]![1]?.onCancel as () => void;
    act(() => onCancel());

    await expect(pending).resolves.toMatchObject({ ok: false });
    expect(store.get(pendingActionsAtom)).toHaveLength(0);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(mocks.makeProposal).not.toHaveBeenCalled();
  });

  it('still resolving, the draft is queued with the prompt left to the runner', () => {
    auth.authenticated = false;
    auth.resolving = true;
    const { result, store } = renderPublisher();
    act(() => {
      void result.current.add(CLAIM);
    });
    expect(auth.promptSignIn).not.toHaveBeenCalled();
    expect(store.get(pendingActionsAtom)[0]?.onSignedOut).toMatchObject({
      prompt: { component: 'template_add_form', auth_continuation: 'queued' },
    });
  });

  it('a second draft turned away while the first waits goes back into its form, after the submit', async () => {
    Object.assign(account, { personalSpaceId: null, isRegistered: false, isSetupPending: true });
    const { result } = renderPublisher();
    act(() => {
      void result.current.add(CLAIM);
    });

    const restore = vi.fn();
    let second!: Promise<TemplateAddResult>;
    act(() => {
      result.current.holdAddDraft(restore);
      second = result.current.add(CLAIM);
      // Not inside the submit: the form clears itself right after `onSubmit`, and that would win.
      expect(restore).not.toHaveBeenCalled();
    });

    await expect(second).resolves.toMatchObject({ ok: false });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(mocks.makeProposal).not.toHaveBeenCalled();
  });

  it('a published draft never puts itself back in the form', async () => {
    const { result } = renderPublisher();
    const restore = vi.fn();
    await act(async () => {
      result.current.holdAddDraft(restore);
      await result.current.add(CLAIM);
    });
    expect(restore).not.toHaveBeenCalled();
  });

  it('while a new account is set up, the draft is queued and published once the personal space exists', async () => {
    role(false, false);
    Object.assign(account, { personalSpaceId: null, isRegistered: false, isSetupPending: true });
    const { result, rerender, store, queryClient } = renderPublisher();

    let outcome: TemplateAddResult | undefined;
    let pending!: Promise<TemplateAddResult>;
    act(() => {
      pending = result.current.add(CLAIM);
    });
    void pending.then(r => (outcome = r));

    const queued = store.get(pendingActionsAtom);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ requires: 'personalSpace' });
    expect(JSON.parse(queued[0]!.intent!)).toEqual(CLAIM);
    expect(mocks.makeProposal).not.toHaveBeenCalled();

    // The space lands: the mounted hook replays the draft into it.
    Object.assign(account, { personalSpaceId: PERSONAL_SPACE, isRegistered: true, isSetupPending: false });
    queryClient.setQueryData(['personal-space-id', ADDRESS.toLowerCase()], {
      isRegistered: true,
      personalSpaceId: PERSONAL_SPACE,
      personalEntityId: null,
    });
    rerender();
    await act(async () => {
      await queued[0]!.run();
    });

    expect(mocks.makeProposal).toHaveBeenCalledTimes(1);
    expect(mocks.makeProposal.mock.calls[0]![0]).toMatchObject({ spaceId: PERSONAL_SPACE });
    expect(outcome).toMatchObject({ ok: true, spaceId: PERSONAL_SPACE });
  });

  it('a queued draft dropped by a sign-out settles as not added', async () => {
    Object.assign(account, { personalSpaceId: null, isRegistered: false, isSetupPending: true });
    const { result, store } = renderPublisher();

    let pending!: Promise<TemplateAddResult>;
    act(() => {
      pending = result.current.add(CLAIM);
    });
    act(() => store.set(pendingActionsAtom, []));

    await expect(pending).resolves.toMatchObject({ ok: false });
    expect(mocks.makeProposal).not.toHaveBeenCalled();
  });

  it('a queued draft is dropped, not published later, when the page goes away first', async () => {
    Object.assign(account, { personalSpaceId: null, isRegistered: false, isSetupPending: true });
    const { result, store, unmount } = renderPublisher();

    let pending!: Promise<TemplateAddResult>;
    act(() => {
      pending = result.current.add(CLAIM);
    });
    expect(store.get(pendingActionsAtom)).toHaveLength(1);

    unmount();
    expect(store.get(pendingActionsAtom)).toHaveLength(0);
    await expect(pending).resolves.toMatchObject({ ok: false });
  });
});

/** The `action_completed` / `action_failed` events the add recorded. */
function captured(event: string) {
  return mocks.capture.mock.calls.filter(([name]) => name === event).map(([, properties]) => properties);
}

describe('useTemplateAddPublish analytics', () => {
  it('a published add records one publish action with its page, kind, surface and new entity', async () => {
    const { result } = renderPublisher();

    let outcome: TemplateAddResult | undefined;
    await act(async () => {
      result.current.holdAddDraft(() => {}, 'add_supporting_claim');
      outcome = await result.current.add(CLAIM);
    });

    expect(captured('action_completed')).toEqual([
      expect.objectContaining({
        action_kind: 'publish',
        outcome: 'succeeded',
        component: 'template_add_form',
        target_type: 'entity',
        target_id: PAGE,
        add_kind: 'claim',
        add_surface: 'add_supporting_claim',
        replayed: false,
        entity_id: outcome?.ok ? outcome.id : 'missing',
        space_id: PAGE_SPACE,
      }),
    ]);
    // Nothing the viewer wrote goes out with it.
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toContain('Aid entered');
    expect(captured('action_failed')).toEqual([]);
  });

  it('a failed publish records the publish as failed', async () => {
    publishes(false);
    const { result } = renderPublisher();

    await act(async () => {
      await result.current.add({ kind: 'event', draft: { title: 'Ceasefire signed' } });
    });

    expect(captured('action_completed')).toEqual([
      expect.objectContaining({
        action_kind: 'publish',
        outcome: 'failed',
        failure_code: 'publish_failed',
        add_kind: 'event',
        replayed: false,
      }),
    ]);
    expect(captured('action_failed')).toEqual([expect.objectContaining({ failure_code: 'publish_failed' })]);
  });

  it('a draft queued signed out records nothing until it publishes after sign-up, then records the replay', async () => {
    role(false, false);
    auth.authenticated = false;
    Object.assign(account, { personalSpaceId: null, isRegistered: false, address: null });
    const { result, rerender, store, queryClient } = renderPublisher();

    // Pressed on the topic's own page, drawn by its template.
    const pressPath = `/space/${PAGE_SPACE}/${PAGE}`;
    window.history.replaceState(null, '', pressPath);
    const unregister = registerPageTemplate({ entityId: PAGE, template: 'topic', renderer: 'template' });
    act(() => {
      result.current.holdAddDraft(() => {}, 'add_claim');
      void result.current.add(CLAIM);
    });
    const [queued] = store.get(pendingActionsAtom);
    const pressViewId = queued!.context?.page_view_id;
    // The "+" it came from survives the sign-up (and a Google redirect) inside the queued intent.
    expect(JSON.parse(queued!.intent!)).toEqual({ ...CLAIM, surface: 'add_claim' });
    expect(queued!.context).toMatchObject({ component: 'template_add_form', page_template: 'topic' });
    expect(captured('action_completed')).toEqual([]);

    // By the time it publishes the viewer is somewhere else, with no template registered.
    unregister();
    window.history.replaceState(null, '', '/explore');

    auth.authenticated = true;
    Object.assign(account, { personalSpaceId: PERSONAL_SPACE, isRegistered: true, address: ADDRESS });
    queryClient.setQueryData(['personal-space-id', ADDRESS.toLowerCase()], {
      isRegistered: true,
      personalSpaceId: PERSONAL_SPACE,
      personalEntityId: null,
    });
    rerender();
    await act(async () => {
      await queued!.run();
    });

    expect(captured('action_completed')).toEqual([
      expect.objectContaining({
        action_kind: 'publish',
        outcome: 'succeeded',
        component: 'template_add_form',
        target_id: PAGE,
        add_kind: 'claim',
        add_surface: 'add_claim',
        replayed: true,
        space_id: PERSONAL_SPACE,
        // The press's page, not the one the viewer is on when it publishes.
        page_path: pressPath,
        page_view_id: pressViewId,
        page_template: 'topic',
        page_template_renderer: 'template',
      }),
    ]);
    window.history.replaceState(null, '', '/');
  });

  it('drops a surface that is not a plain form name', async () => {
    const { result } = renderPublisher();
    await act(async () => {
      result.current.holdAddDraft(() => {}, 'Aid entered on Monday');
      await result.current.add(CLAIM);
    });
    expect(captured('action_completed')[0]).not.toHaveProperty('add_surface');
  });
});

describe('a source add', () => {
  const SOURCE = {
    kind: 'source' as const,
    draft: {
      url: 'https://example.com/a',
      entityId: 'c'.repeat(32),
      link: topicCoverageIngestionLink(PAGE, 'Gaza ceasefire', PAGE_SPACE),
    },
  };
  const edits = (spaceId: string) => ({
    entityId: SOURCE.draft.entityId,
    name: 'The story',
    values: [],
    relations: [{ spaceId }],
  });
  beforeEach(() => {
    source.prepare.mockReset().mockResolvedValue({ kind: 'edits', build: edits });
  });
  const captured = (event: string) => mocks.capture.mock.calls.filter(([name]) => name === event).map(call => call[1]);

  it.each([
    ['an editor', true, PAGE_SPACE],
    ['anyone else', false, PERSONAL_SPACE],
  ])("%s publishes it as one edit, in the space template adds use, and it's recorded", async (_who, editor, space) => {
    role(editor, editor);
    const { result } = renderPublisher();
    const stages: string[] = [];
    let outcome: TemplateAddResult | undefined;
    await act(async () => {
      result.current.holdAddDraft(() => {}, 'add_source');
      outcome = await result.current.add(SOURCE, { onStage: stage => stages.push(stage) });
    });
    expect(outcome).toEqual({ ok: true, id: SOURCE.draft.entityId, spaceId: space, name: 'The story' });
    expect(stages).toEqual(['fetching', 'publishing']);
    expect(mocks.makeProposal).toHaveBeenCalledTimes(1);
    expect(mocks.makeProposal.mock.calls[0]![0]).toMatchObject({ spaceId: space, name: 'Add source: The story' });
    expect(captured('action_completed')[0]).toMatchObject({ add_kind: 'source', add_surface: 'add_source' });
  });

  it('a duplicate publishes nothing and asks nobody into the space', async () => {
    role(false, false);
    source.prepare.mockResolvedValue({ kind: 'duplicate', message: 'Already here.' });
    const { result } = renderPublisher();
    await act(async () => {
      expect(await result.current.add(SOURCE)).toEqual({ ok: false, error: 'Already here.', reason: 'duplicate' });
    });
    expect(mocks.makeProposal).not.toHaveBeenCalled();
    expect(mocks.ensure).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
    expect(captured('action_failed')[0]).toMatchObject({ failure_code: 'conflict' });
  });

  it('an earlier try that landed counts as added, without a second publish', async () => {
    source.prepare.mockResolvedValue({ kind: 'landed', id: SOURCE.draft.entityId, spaceId: PAGE_SPACE, name: 'S' });
    const { result } = renderPublisher();
    await act(async () => expect(await result.current.add(SOURCE)).toMatchObject({ ok: true }));
    expect(mocks.makeProposal).not.toHaveBeenCalled();
  });

  it('a read that fails publishes nothing, and the row says so rather than the status bar', async () => {
    source.prepare.mockRejectedValue(new Error('graph down'));
    const { result } = renderPublisher();
    await act(async () => {
      const outcome = await result.current.add(SOURCE);
      expect(outcome).toMatchObject({ ok: false });
      expect(outcome).not.toHaveProperty('reason');
    });
    expect(mocks.makeProposal).not.toHaveBeenCalled();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it('signed out, it waits for the sign-up and then publishes to the press that is waiting', async () => {
    auth.authenticated = false;
    const { result, rerender, store } = renderPublisher();
    const stages: string[] = [];
    let pending!: Promise<TemplateAddResult>;
    act(() => {
      pending = result.current.add(SOURCE, { onStage: stage => stages.push(stage) });
    });
    expect(auth.promptSignIn).toHaveBeenCalledTimes(1);
    expect(source.prepare).not.toHaveBeenCalled();
    auth.authenticated = true;
    rerender();
    await act(async () => {
      await store.get(pendingActionsAtom)[0]!.run();
    });
    await expect(pending).resolves.toMatchObject({ ok: true });
    expect(stages).toEqual(['fetching', 'publishing']);
  });

  it('withdrawn while its page is being read, it publishes nothing and its link goes back in the form', async () => {
    auth.authenticated = false;
    let prepared!: (value: unknown) => void;
    source.prepare.mockReturnValue(new Promise(resolve => (prepared = resolve)));
    const { result, rerender, store } = renderPublisher();
    const restore = vi.fn();
    let pending!: Promise<TemplateAddResult>;
    act(() => {
      result.current.holdAddDraft(restore, 'add_source');
      pending = result.current.add(SOURCE);
    });
    auth.authenticated = true;
    rerender();
    let replay!: Promise<void> | void;
    act(() => {
      replay = store.get(pendingActionsAtom)[0]!.run();
    });
    await act(async () => {
      store.set(pendingActionsAtom, []);
      prepared({ kind: 'edits', build: edits });
      await replay;
    });
    await expect(pending).resolves.toMatchObject({ ok: false, reason: 'withdrawn' });
    expect(restore).toHaveBeenCalledTimes(1);
    expect(mocks.makeProposal).not.toHaveBeenCalled();
  });

  it.each([
    ['published', { kind: 'edits', build: edits }],
    ['a duplicate', { kind: 'duplicate', message: 'Already here.' }],
  ])('a replay that ran (%s) leaves the form alone', async (_name, prepared) => {
    auth.authenticated = false;
    source.prepare.mockResolvedValue(prepared);
    const { result, rerender, store } = renderPublisher();
    const restore = vi.fn();
    act(() => {
      result.current.holdAddDraft(restore, 'add_source');
      void result.current.add(SOURCE);
    });
    auth.authenticated = true;
    rerender();
    await act(async () => {
      await store.get(pendingActionsAtom)[0]!.run();
    });
    expect(restore).not.toHaveBeenCalled();
  });

  it('a claim withdrawn during its replay goes back in its form too', async () => {
    auth.authenticated = false;
    const { result, rerender, store } = renderPublisher();
    const restore = vi.fn();
    let pending!: Promise<TemplateAddResult>;
    act(() => {
      result.current.holdAddDraft(restore, 'add_claim');
      pending = result.current.add({ kind: 'claim', draft: { title: 'A claim', kind: 'fact' } });
    });
    auth.authenticated = true;
    rerender();
    await act(async () => {
      const replay = store.get(pendingActionsAtom)[0]!.run();
      store.set(pendingActionsAtom, []);
      await replay;
    });
    await expect(pending).resolves.toMatchObject({ ok: false, reason: 'withdrawn' });
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['its own page', PAGE, true],
    ['another page', 'd'.repeat(32), false],
  ])('a replay carries the link of %s', async (_name, pageId, published) => {
    auth.authenticated = false;
    const { result, rerender, store } = renderPublisher();
    const link = topicCoverageIngestionLink(pageId, 'Gaza ceasefire', PAGE_SPACE);
    let pending!: Promise<TemplateAddResult>;
    act(() => {
      pending = result.current.add({ ...SOURCE, draft: { ...SOURCE.draft, link } });
    });
    auth.authenticated = true;
    rerender();
    await act(async () => {
      await store.get(pendingActionsAtom)[0]!.run();
    });
    await expect(pending).resolves.toMatchObject({ ok: published });
    if (published) expect(source.prepare).toHaveBeenCalledWith(expect.objectContaining({ draft: SOURCE.draft }));
    else expect(source.prepare).not.toHaveBeenCalled();
  });

  it('a stored draft that was tampered with is dropped', () => {
    const intent = (draft: unknown) => JSON.stringify({ kind: 'source', draft });
    expect(parseTemplateAddIntent(intent(SOURCE.draft))).toEqual(SOURCE);
    expect(parseTemplateAddIntent(intent({ ...SOURCE.draft, url: 'javascript:alert(1)' }))).toBeNull();
    expect(parseTemplateAddIntent(intent({ ...SOURCE.draft, entityId: 'nope' }))).toBeNull();
    expect(parseTemplateAddIntent(intent({ ...SOURCE.draft, link: undefined }))).toBeNull();
    const link = { ...SOURCE.draft.link, propertyId: 'd'.repeat(32) };
    expect(parseTemplateAddIntent(intent({ ...SOURCE.draft, link }))).toBeNull();
    expect(parseTemplateAddIntent(intent(null))).toBeNull();
  });
});

describe('publishBuilt', () => {
  const build = (spaceId: string) => ({ entityId: 'c'.repeat(32), name: 'Built', values: [], relations: [], spaceId });
  it('publishes edits made elsewhere with the same write-space rule', async () => {
    role(false, true);
    const { result } = renderPublisher();
    await act(async () => {
      expect(
        await result.current.publishBuilt({ noun: 'source', nounWithArticle: 'a source', kind: 'source', build })
      ).toMatchObject({ ok: true });
    });
    expect(mocks.makeProposal.mock.calls[0]![0]).toMatchObject({ spaceId: PERSONAL_SPACE });
  });
  it('refuses a viewer with no account to write from', async () => {
    Object.assign(account, { personalSpaceId: null, isRegistered: false });
    const { result } = renderPublisher();
    await act(async () => {
      expect(
        await result.current.publishBuilt({ noun: 'source', nounWithArticle: 'a source', kind: 'source', build })
      ).toMatchObject({ ok: false });
    });
    expect(mocks.makeProposal).not.toHaveBeenCalled();
  });
});

describe('publishBuilt with several entities', () => {
  const built = {
    noun: 'claims',
    nounWithArticle: 'claims',
    kind: 'found_claims' as const,
    surface: 'find_claims',
    quiet: true,
    build: vi.fn(() => ({ entityId: 'one', entityIds: ['one', 'two'], name: 'An article', values: [], relations: [] })),
  };

  it.each([
    ['an editor', true, PAGE_SPACE],
    ['a non-editor member', false, PERSONAL_SPACE],
  ])('publishes them as one edit where %s may write', async (_, isEditor, spaceId) => {
    role(isEditor, true);
    const { result } = renderPublisher();
    let outcome: TemplateAddResult | undefined;
    await act(async () => {
      outcome = await result.current.publishBuilt(built);
    });
    expect(built.build).toHaveBeenLastCalledWith(spaceId, OWNER);
    expect(outcome).toEqual({ ok: true, id: 'one', ids: ['one', 'two'], spaceId });
    expect(mocks.makeProposal).toHaveBeenCalledTimes(1);
    expect(mocks.makeProposal.mock.calls[0]![0]).toMatchObject({ spaceId, name: 'Add claims: An article' });
    const completed = mocks.capture.mock.calls.find(([event]) => event === 'action_completed')!;
    expect(completed[1]).toMatchObject({
      add_kind: 'found_claims',
      add_surface: 'find_claims',
      outcome: 'succeeded',
      item_count: 2,
      target_entity_ids: ['one', 'two'],
    });
  });
});
