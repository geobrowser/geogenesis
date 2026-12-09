import { SystemIds } from '@geoprotocol/geo-sdk/lite';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  RANK_POSITION_PROPERTY_ID,
  RANK_TYPE_ID,
  RANK_VOTES_RELATION_TYPE_ID,
  SUBMITTED_TO_PROPERTY_ID,
} from '~/core/ranking-block-ids';
import type { Entity, Profile, Relation, Value } from '~/core/types';

import { isRankSubmittedToBlock } from './my-ranking-entity';
import { getGlobalRankingOgCardData, getRankingOgCardData } from './ranking-og-data';

function entity(partial: Partial<Entity> & { id: string }): Entity {
  return {
    name: null,
    description: null,
    spaces: [],
    types: [],
    values: [],
    relations: [],
    ...partial,
  };
}

const profile: Profile = {
  id: 'author-space',
  spaceId: 'author-space',
  name: 'Alice',
  avatarUrl: null,
  coverUrl: null,
  profileLink: null,
  address: '0x1111111111111111111111111111111111111111',
};

// The period label ("Ends in N days") is computed from the wall clock against
// the fixtures' rankingEndDate, so freeze Date to keep these tests deterministic.
// Without this, a hardcoded end date produces a singular "Ends in 1 day" exactly
// one day before it, and "Ended" after — making the suite fail only on specific
// calendar days. Fake only Date so async/real timers are unaffected.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-06-20T00:00:00.000Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('isRankSubmittedToBlock', () => {
  it('requires a non-deleted submitted-to relation in the author space', () => {
    const rank = entity({
      id: 'rank-1',
      relations: [
        {
          id: 'submitted',
          entityId: 'rank-1',
          isDeleted: false,
          type: { id: SUBMITTED_TO_PROPERTY_ID, name: null },
          fromEntity: { id: 'rank-1', name: null },
          toEntity: { id: 'block-1', name: null, value: 'block-1' },
          renderableType: 'RELATION',
          spaceId: 'author-space',
        },
      ],
    });

    expect(isRankSubmittedToBlock(rank, 'author-space', 'block-1')).toBe(true);
    expect(isRankSubmittedToBlock(rank, 'other-space', 'block-1')).toBe(false);
  });
});

describe('getRankingOgCardData', () => {
  it('normalizes rank, author, period, and ordered entry data', async () => {
    const rank = entity({
      id: 'rank-1',
      name: 'Rank entity name',
      types: [{ id: RANK_TYPE_ID, name: 'Rank' }],
      relations: [
        {
          id: 'submitted',
          entityId: 'rank-1',
          isDeleted: false,
          type: { id: SUBMITTED_TO_PROPERTY_ID, name: null },
          fromEntity: { id: 'rank-1', name: null },
          toEntity: { id: 'block-1', name: null, value: 'block-1' },
          renderableType: 'RELATION',
          spaceId: 'author-space',
        },
        {
          id: 'vote-b',
          entityId: 'rank-1',
          isDeleted: false,
          type: { id: RANK_VOTES_RELATION_TYPE_ID, name: null },
          fromEntity: { id: 'rank-1', name: null },
          toEntity: { id: 'entry-b', name: null, value: 'entry-b' },
          renderableType: 'RELATION',
          spaceId: 'author-space',
          position: '00000000000000000000000000000001',
        },
        {
          id: 'vote-a',
          entityId: 'rank-1',
          isDeleted: false,
          type: { id: RANK_VOTES_RELATION_TYPE_ID, name: null },
          fromEntity: { id: 'rank-1', name: null },
          toEntity: { id: 'entry-a', name: null, value: 'entry-a' },
          renderableType: 'RELATION',
          spaceId: 'author-space',
          position: '00000000000000000000000000000000',
        },
      ],
    });
    const block = entity({ id: 'block-1', name: 'Top projects' });
    const entries = [
      entity({ id: 'entry-a', name: 'Entry A', description: 'First' }),
      entity({ id: 'entry-b', name: 'Entry B', description: 'Second' }),
    ];

    const data = await getRankingOgCardData(
      {
        rankEntityId: 'rank-1',
        authorSpaceId: 'author-space',
        blockEntityId: 'block-1',
        blockEntitySpaceId: 'block-space',
        rankingEndDate: '2026-06-30',
      },
      {
        fetchEntity: async id => (id === 'rank-1' ? rank : block),
        fetchEntityPage: async id => (id === 'rank-1' ? { entity: rank, relations: rank.relations } : null),
        fetchEntities: async () => entries,
        fetchProfile: async () => profile,
      }
    );

    expect(data?.title).toBe('Top projects');
    expect(data?.author.name).toBe('Alice');
    expect(data?.periodLabel).toMatch(/^Ends in \d+ days$|^Ended$/);
    expect(data?.entries.map(entry => entry.entityId)).toEqual(['entry-a', 'entry-b']);
  });

  it('backfills a pending (unpublished) entry name from the proposer edits instead of "Untitled"', async () => {
    const rank = entity({
      id: 'rank-1',
      types: [{ id: RANK_TYPE_ID, name: 'Rank' }],
      relations: [
        {
          id: 'submitted',
          entityId: 'rank-1',
          isDeleted: false,
          type: { id: SUBMITTED_TO_PROPERTY_ID, name: null },
          fromEntity: { id: 'rank-1', name: null },
          toEntity: { id: 'block-1', name: null, value: 'block-1' },
          renderableType: 'RELATION',
          spaceId: 'author-space',
        },
        {
          id: 'vote-a',
          entityId: 'rank-1',
          isDeleted: false,
          type: { id: RANK_VOTES_RELATION_TYPE_ID, name: null },
          fromEntity: { id: 'rank-1', name: null },
          toEntity: { id: 'entry-pending', name: null, value: 'entry-pending' },
          renderableType: 'RELATION',
          spaceId: 'author-space',
          position: '00000000000000000000000000000000',
        },
      ],
    });

    const data = await getRankingOgCardData(
      {
        rankEntityId: 'rank-1',
        authorSpaceId: 'author-space',
        blockEntityId: 'block-1',
        blockEntitySpaceId: 'block-space',
      },
      {
        fetchEntity: async id => (id === 'rank-1' ? rank : entity({ id: 'block-1', name: 'Top projects' })),
        fetchEntityPage: async id => (id === 'rank-1' ? { entity: rank, relations: rank.relations } : null),
        // The pending entity isn't in the published index, so it resolves to "Untitled".
        fetchEntities: async () => [],
        fetchProfile: async () => profile,
        fetchPendingEntries: async ({ unresolvedEntityIds, proposerSpaceIds }) => {
          expect(unresolvedEntityIds).toEqual(['entry-pending']);
          expect(proposerSpaceIds).toEqual(['author-space']);
          return {
            pendingEntityIds: new Set(['entry-pending']),
            entriesByEntityId: new Map([
              [
                'entry-pending',
                { entityId: 'entry-pending', name: 'Mao: The Unknown Story', description: null, image: null },
              ],
            ]),
          };
        },
      }
    );

    expect(data?.entries[0]?.name).toBe('Mao: The Unknown Story');
  });

  it('rejects ranks that were not submitted to the requested block', async () => {
    const data = await getRankingOgCardData(
      {
        rankEntityId: 'rank-1',
        authorSpaceId: 'author-space',
        blockEntityId: 'block-1',
        blockEntitySpaceId: 'block-space',
      },
      {
        fetchEntity: async () => entity({ id: 'rank-1', types: [{ id: RANK_TYPE_ID, name: 'Rank' }] }),
        fetchEntityPage: async () => ({
          entity: entity({ id: 'rank-1', types: [{ id: RANK_TYPE_ID, name: 'Rank' }] }),
          relations: [],
        }),
        fetchEntities: async () => [],
        fetchProfile: async () => profile,
      }
    );

    expect(data).toBeNull();
  });

  // GEO-3962: the block lives in one space, the ranked topics in another (Root). The card
  // rendered "Untitled" + placeholder images because entries were looked up in the block space.
  it('resolves entries that live in other spaces, preferring block-space values', async () => {
    const textValue = (entityId: string, propertyId: string, spaceId: string, value: string) =>
      ({
        id: `${entityId}-${propertyId}-${spaceId}`,
        entity: { id: entityId, name: null },
        property: { id: propertyId, name: null },
        value,
        spaceId,
        isDeleted: false,
      }) as unknown as Value;
    const cover = (entityId: string, spaceId: string, url: string) =>
      ({
        id: `${entityId}-cover-${spaceId}`,
        entityId,
        isDeleted: false,
        type: { id: SystemIds.COVER_PROPERTY, name: null },
        fromEntity: { id: entityId, name: null },
        toEntity: { id: `${entityId}-img`, name: null, value: url },
        renderableType: 'IMAGE',
        spaceId,
      }) as unknown as Relation;
    const vote = (entityId: string, position: string) =>
      ({
        id: `vote-${entityId}`,
        entityId: 'rank-1',
        isDeleted: false,
        type: { id: RANK_VOTES_RELATION_TYPE_ID, name: null },
        fromEntity: { id: 'rank-1', name: null },
        toEntity: { id: entityId, name: null, value: entityId },
        renderableType: 'RELATION',
        spaceId: 'author-space',
        position,
      }) as unknown as Relation;
    const rank = entity({
      id: 'rank-1',
      types: [{ id: RANK_TYPE_ID, name: 'Rank' }],
      relations: [
        {
          id: 'submitted',
          entityId: 'rank-1',
          isDeleted: false,
          type: { id: SUBMITTED_TO_PROPERTY_ID, name: null },
          fromEntity: { id: 'rank-1', name: null },
          toEntity: { id: 'block-1', name: null, value: 'block-1' },
          renderableType: 'RELATION',
          spaceId: 'author-space',
        },
        vote('sports', '00000000000000000000000000000000'),
        vote('politics', '00000000000000000000000000000001'),
      ],
    });
    const sports = entity({
      id: 'sports',
      values: [textValue('sports', SystemIds.NAME_PROPERTY, 'root-space', 'Sports')],
    });
    const politics = entity({
      id: 'politics',
      values: [
        textValue('politics', SystemIds.NAME_PROPERTY, 'root-space', 'Politics (Root)'),
        textValue('politics', SystemIds.NAME_PROPERTY, 'block-space', 'US Politics'),
      ],
      relations: [cover('politics', 'root-space', 'ipfs://capitol')],
    });
    const fetchEntities = vi.fn(async (ids: string[]) => [sports, politics].filter(e => ids.includes(e.id)));

    const data = await getRankingOgCardData(
      {
        rankEntityId: 'rank-1',
        authorSpaceId: 'author-space',
        blockEntityId: 'block-1',
        blockEntitySpaceId: 'block-space',
      },
      {
        fetchEntity: async id => (id === 'rank-1' ? rank : entity({ id: 'block-1', name: 'Community topics' })),
        fetchEntityPage: async id => (id === 'rank-1' ? { entity: rank, relations: rank.relations } : null),
        fetchEntities,
        fetchProfile: async () => profile,
        fetchPendingEntries: async () => ({ entriesByEntityId: new Map() }) as never,
      }
    );

    expect(fetchEntities).toHaveBeenCalledWith(['sports', 'politics']);
    expect(data?.entries).toEqual([
      { entityId: 'sports', name: 'Sports', description: null, image: null },
      { entityId: 'politics', name: 'US Politics', description: null, image: 'ipfs://capitol' },
    ]);
  });
});

describe('getGlobalRankingOgCardData', () => {
  it('uses the block name and global rank positions for the card', async () => {
    const block = entity({
      id: 'block-1',
      name: 'Top projects',
      relations: [
        {
          id: 'rank-b',
          entityId: 'block-1',
          isDeleted: false,
          type: { id: RANK_POSITION_PROPERTY_ID, name: null },
          fromEntity: { id: 'block-1', name: null },
          toEntity: { id: 'entry-b', name: null, value: 'entry-b' },
          renderableType: 'RELATION',
          spaceId: 'block-space',
          position: '00000000000000000000000000000001',
        },
        {
          id: 'rank-a',
          entityId: 'block-1',
          isDeleted: false,
          type: { id: RANK_POSITION_PROPERTY_ID, name: null },
          fromEntity: { id: 'block-1', name: null },
          toEntity: { id: 'entry-a', name: null, value: 'entry-a' },
          renderableType: 'RELATION',
          spaceId: 'block-space',
          position: '00000000000000000000000000000000',
        },
      ],
    });
    const entries = [
      entity({ id: 'entry-a', name: 'Entry A', description: 'First' }),
      entity({ id: 'entry-b', name: 'Entry B', description: 'Second' }),
    ];

    const data = await getGlobalRankingOgCardData(
      {
        blockEntityId: 'block-1',
        blockEntitySpaceId: 'block-space',
        rankingEndDate: '2026-06-30',
      },
      {
        fetchEntity: async id => (id === 'block-1' ? block : null),
        fetchEntityPage: async id => (id === 'block-1' ? { entity: block, relations: block.relations } : null),
        fetchEntities: async () => entries,
        fetchProfile: async () => profile,
      }
    );

    expect(data?.kind).toBe('global');
    expect(data?.title).toBe('Top projects');
    expect(data?.entries.map(entry => entry.entityId)).toEqual(['entry-a', 'entry-b']);
  });
});
