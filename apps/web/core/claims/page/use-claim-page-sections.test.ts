import { renderHook } from '@testing-library/react';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TOPICS_PROPERTY_ID } from '~/core/claims/ontology';
import { SOURCES_PROPERTY_ID } from '~/core/debates/ontology';
import type { Entity, Relation } from '~/core/types';

import { useClaimPageSections } from './use-claim-page-sections';

const CLAIM = 'cccccccccccccccccccccccccccccccc';
const SPACE = '11111111111111111111111111111111';
const VIEWER_SPACE = '99999999999999999999999999999999';
const T1 = 'a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1';
const S_PAGE = '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a';
const S_VIEWER = '5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b5b';

const mocks = vi.hoisted(() => ({
  entity: null as unknown,
  viewerEntity: null as unknown,
  viewerSpaceId: null as string | null,
  claimRows: [] as unknown[],
  stanceRows: { supporting: [] as unknown[], opposing: [] as unknown[] },
  calls: {
    entity: [] as unknown[],
    media: [] as unknown[],
    sources: [] as unknown[],
    record: [] as unknown[],
    stance: [] as unknown[],
  },
}));

vi.mock('~/core/sync/use-store', () => ({
  useQueryEntity: (args: { spaceId?: string; enabled?: boolean }) => {
    mocks.calls.entity.push(args);
    if (!args.enabled) return { entity: null, isLoading: false };
    return { entity: args.spaceId === VIEWER_SPACE ? mocks.viewerEntity : mocks.entity, isLoading: false };
  },
}));
vi.mock('~/core/templates/adapters/use-topic-media-batch', () => ({
  useTopicMediaBatch: (ids: string[]) => {
    mocks.calls.media.push(ids);
    return { data: new Map([[T1, 'ipfs://t1']]) };
  },
}));
vi.mock('~/core/templates/adapters/use-viewer-sources', async importOriginal => ({
  ...(await importOriginal<object>()),
  useViewerSpaceId: () => mocks.viewerSpaceId,
}));
vi.mock('~/core/templates/adapters/use-hydrated-source-cards', () => ({
  useHydratedSourceCards: (args: { sources: { id: string; name: string | null }[]; enabled: boolean }) => {
    mocks.calls.sources.push(args);
    return {
      items: args.enabled
        ? args.sources.map(s => ({ id: s.id, kind: 'source', kindLabel: 'Source', title: s.name }))
        : [],
      isLoading: false,
    };
  },
}));
vi.mock('~/core/claims/browse/use-claim-record', () => ({
  useClaimRecord: (args: unknown) => {
    mocks.calls.record.push(args);
    return { claimRows: mocks.claimRows, claimsLoading: false, claimsError: false };
  },
}));
vi.mock('~/core/claims/stance/use-claim-stance-claims', () => ({
  useClaimStanceClaims: (args: { side: 'supporting' | 'opposing' }) => {
    mocks.calls.stance.push(args);
    return { rows: mocks.stanceRows[args.side] };
  },
}));
vi.mock('~/core/claims/stance/claim-stance-query', () => ({
  curatedStanceRows: (entity: unknown, side: string) => (entity && side === 'opposing' ? [{ entityId: id('c0') }] : []),
}));

function id(prefix: string) {
  return prefix.repeat(16).slice(0, 32);
}

function relation(typeId: string, toId: string, name: string, toSpaceId?: string): Relation {
  return {
    id: `${typeId}-${toId}`,
    entityId: CLAIM,
    spaceId: SPACE,
    type: { id: typeId, name: null },
    fromEntity: { id: CLAIM, name: 'Claim' },
    toEntity: { id: toId, name, value: toId },
    toSpaceId,
    renderableType: 'RELATION',
  } as Relation;
}

function claim(relations: Relation[]): Entity {
  return { id: CLAIM, name: 'Claim', relations } as unknown as Entity;
}

function claimRow(prefix: string) {
  return { entityId: id(prefix), title: `Claim ${prefix}`, description: null, spaceId: SPACE };
}

beforeEach(() => {
  mocks.entity = claim([
    relation(TOPICS_PROPERTY_ID, T1, 'AI', '22222222222222222222222222222222'),
    relation(TOPICS_PROPERTY_ID, T1, 'AI'),
    relation(SOURCES_PROPERTY_ID, S_PAGE, 'Page source'),
  ]);
  mocks.viewerEntity = claim([relation(SOURCES_PROPERTY_ID, S_VIEWER, 'My source')]);
  mocks.viewerSpaceId = null;
  mocks.claimRows = [];
  mocks.stanceRows = { supporting: [], opposing: [] };
  for (const key of Object.keys(mocks.calls) as (keyof typeof mocks.calls)[]) mocks.calls[key] = [];
});

describe('useClaimPageSections', () => {
  it('asks for nothing until enabled', () => {
    const { result } = renderHook(() => useClaimPageSections({ claimId: CLAIM, spaceId: SPACE, enabled: false }));

    expect(mocks.calls.entity.every(call => (call as { enabled: boolean }).enabled === false)).toBe(true);
    expect(mocks.calls.media.every(ids => (ids as string[]).length === 0)).toBe(true);
    expect(mocks.calls.sources.every(call => (call as { enabled: boolean }).enabled === false)).toBe(true);
    expect(mocks.calls.record.at(-1)).toMatchObject({
      claimsEnabled: false,
      debatesEnabled: false,
      countsEnabled: false,
    });
    // The panel's lists are only ever read from the cache.
    expect(mocks.calls.stance.every(call => (call as { enabled: boolean }).enabled === false)).toBe(true);
    expect(result.current).toMatchObject({ topics: [], sources: [], moreClaims: [], topicsSettled: false });
  });

  it('lists each topic once, linked in its own space, with its image', () => {
    const { result } = renderHook(() => useClaimPageSections({ claimId: CLAIM, spaceId: SPACE, enabled: true }));

    expect(result.current.topics).toEqual([
      { id: T1, label: 'AI', imageUrl: 'ipfs://t1', href: `/space/22222222222222222222222222222222/${T1}` },
    ]);
    expect(mocks.calls.media.at(-1)).toEqual([T1]);
    // The record is asked with the claim's topics, and never re-reads the debates.
    expect(mocks.calls.record.at(-1)).toMatchObject({
      topicIds: [T1],
      claimsEnabled: true,
      debatesEnabled: false,
      countsEnabled: false,
    });
  });

  it("adds the signed-in viewer's own sources after the page's", () => {
    mocks.viewerSpaceId = VIEWER_SPACE;
    const { result } = renderHook(() => useClaimPageSections({ claimId: CLAIM, spaceId: SPACE, enabled: true }));
    expect(result.current.sources.map(item => item.id)).toEqual([S_PAGE, S_VIEWER]);
    expect(result.current.sourcesSettled).toBe(true);
  });

  it('shows only the page’s sources when signed out', () => {
    const { result } = renderHook(() => useClaimPageSections({ claimId: CLAIM, spaceId: SPACE, enabled: true }));
    expect(result.current.sources.map(item => item.id)).toEqual([S_PAGE]);
    expect(mocks.calls.entity.some(call => (call as { spaceId?: string }).spaceId === VIEWER_SPACE)).toBe(false);
  });

  it('drops the claim itself and what the Supporting / Opposing panel lists, and keeps six', () => {
    mocks.claimRows = [
      { ...claimRow('cc'), entityId: CLAIM },
      claimRow('c0'),
      claimRow('d1'),
      claimRow('d2'),
      claimRow('d3'),
      claimRow('d4'),
      claimRow('d5'),
      claimRow('d6'),
      claimRow('d7'),
      claimRow('d8'),
    ];
    mocks.stanceRows = { supporting: [{ entityId: id('d1') }], opposing: [{ entityId: id('d3') }] };

    const { result } = renderHook(() => useClaimPageSections({ claimId: CLAIM, spaceId: SPACE, enabled: true }));

    expect(result.current.moreClaims.map(item => item.title)).toEqual([
      'Claim d2',
      'Claim d4',
      'Claim d5',
      'Claim d6',
      'Claim d7',
      'Claim d8',
    ]);
    expect(result.current.moreClaimsSettled).toBe(true);
  });
});
