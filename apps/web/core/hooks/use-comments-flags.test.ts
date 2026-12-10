import { Effect } from 'effect';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchCommentEntitiesForTarget } from '~/core/hooks/use-comments';
import { EntityDecoder } from '~/core/io/decoders/entity';
import { getCommentEntitiesViaReplyRelations } from '~/core/io/queries';
import { fetchPersonalSpaceIds } from '~/core/io/subgraph/fetch-personal-space-ids';
import { fetchProfilesBySpaceIds } from '~/core/io/subgraph/fetch-profile';
import {
  COMMENT_TYPE_ID,
  MARKDOWN_CONTENT_PROPERTY_ID,
  QUOTE_PROPERTY_ID,
  REPLY_TO_PROPERTY_ID,
  STANCE_ENTITY_IDS,
  STANCE_PROPERTY_ID,
  TYPES_PROPERTY_ID,
  WEB_URL_PROPERTY_ID,
} from '~/core/lens/ontology';
import type { Entity, Relation, Value } from '~/core/types';

vi.mock('~/core/io/queries', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/io/queries')>()),
  getCommentEntitiesViaReplyRelations: vi.fn(),
}));
vi.mock('~/core/io/subgraph/fetch-personal-space-ids', () => ({ fetchPersonalSpaceIds: vi.fn() }));
vi.mock('~/core/io/subgraph/fetch-profile', () => ({ fetchProfilesBySpaceIds: vi.fn() }));

const CLAIM = '44444444444444444444444444444444';
const AUTHOR = '66666666666666666666666666666666';
const DAO = '99999999999999999999999999999999';
const PLAIN_AUTHOR = '77777777777777777777777777777777';
const URL = 'https://news.example.com/story?id=7';

const value = (entityId: string, property: string, text: string, spaceId: string): Value => ({
  id: `${entityId}:${property}`,
  entity: { id: entityId, name: null },
  property: { id: property, name: null, dataType: 'TEXT' } as Value['property'],
  value: text,
  spaceId,
});
const relation = (from: string, type: string, to: string, spaceId: string): Relation =>
  ({
    id: `${from}:${type}:${to}`,
    entityId: `${from}:${type}:${to}:e`,
    type: { id: type, name: null },
    fromEntity: { id: from, name: null },
    toEntity: { id: to, name: null, value: to },
    renderableType: 'RELATION',
    spaceId,
    toSpaceId: DAO,
  }) as Relation;

const comment = (id: string, spaceId: string, values: Value[], relations: Relation[]): Entity => ({
  id,
  name: null,
  description: null,
  // The first space is not the author's: a flag's author comes from its slice.
  spaces: [DAO, spaceId],
  types: [],
  values: [value(id, MARKDOWN_CONTENT_PROPERTY_ID, 'Note', spaceId), ...values],
  relations: [
    relation(id, TYPES_PROPERTY_ID, COMMENT_TYPE_ID, spaceId),
    relation(id, REPLY_TO_PROPERTY_ID, CLAIM, spaceId),
    ...relations,
  ],
  createdAt: '1745600000',
});

const FLAG_ID = '11111111111111111111111111111111';
const PLAIN_ID = '22222222222222222222222222222222';
const flagEntity = comment(
  FLAG_ID,
  AUTHOR,
  [value(FLAG_ID, WEB_URL_PROPERTY_ID, URL, AUTHOR), value(FLAG_ID, QUOTE_PROPERTY_ID, 'wages rose 10%', AUTHOR)],
  [relation(FLAG_ID, STANCE_PROPERTY_ID, STANCE_ENTITY_IDS.Context, AUTHOR)]
);
const plainEntity = comment(PLAIN_ID, PLAIN_AUTHOR, [], []);

beforeEach(() => {
  vi.mocked(fetchProfilesBySpaceIds).mockImplementation(ids =>
    Effect.succeed(ids.map(spaceId => ({ spaceId, address: `0x${spaceId}`, name: `name-${spaceId}` }) as never))
  );
  vi.mocked(fetchPersonalSpaceIds).mockReset();
});

describe('fetchCommentEntitiesForTarget, flags', () => {
  it('fills the flag and takes its author from the flag’s space', async () => {
    vi.mocked(getCommentEntitiesViaReplyRelations).mockReturnValue(Effect.succeed([flagEntity, plainEntity]));
    vi.mocked(fetchPersonalSpaceIds).mockResolvedValue(new Set([AUTHOR]));

    const [flag, plain] = await fetchCommentEntitiesForTarget(CLAIM);

    expect(fetchPersonalSpaceIds).toHaveBeenCalledWith([AUTHOR], undefined);
    expect(flag!.flag).toEqual({ quote: 'wages rose 10%', url: URL, pageTitle: null, stance: 'Context' });
    expect(flag!.spaceId).toBe(AUTHOR);
    expect(flag!.author).toMatchObject({ spaceId: AUTHOR, name: `name-${AUTHOR}` });
    expect(plain!.flag).toBeUndefined();
    expect(plain!.spaceId).toBe(DAO);
  });

  it('shows the author’s note, not one another space added to the flag', async () => {
    const spoofed: Entity = {
      ...flagEntity,
      values: [value(FLAG_ID, MARKDOWN_CONTENT_PROPERTY_ID, 'Not mine', PLAIN_AUTHOR), ...flagEntity.values],
    };
    vi.mocked(getCommentEntitiesViaReplyRelations).mockReturnValue(Effect.succeed([spoofed]));
    vi.mocked(fetchPersonalSpaceIds).mockResolvedValue(new Set([AUTHOR, PLAIN_AUTHOR]));

    const [flag] = await fetchCommentEntitiesForTarget(CLAIM);
    expect(flag!.flag).toBeDefined();
    expect(flag!.markdownContent).toBe('Note');
  });

  it('skips the space lookup when no comment has a stance', async () => {
    vi.mocked(getCommentEntitiesViaReplyRelations).mockReturnValue(Effect.succeed([plainEntity]));
    await fetchCommentEntitiesForTarget(CLAIM);
    expect(fetchPersonalSpaceIds).not.toHaveBeenCalled();
  });

  it('shows flags as plain comments when the space lookup fails', async () => {
    vi.mocked(getCommentEntitiesViaReplyRelations).mockReturnValue(Effect.succeed([flagEntity]));
    vi.mocked(fetchPersonalSpaceIds).mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const [flag] = await fetchCommentEntitiesForTarget(CLAIM);
    expect(flag!.flag).toBeUndefined();
    expect(flag!.markdownContent).toBe('Note');
  });

  describe('as decoded from the API', () => {
    const rawValue = (spaceId: string, propertyId: string, text: string) => ({
      spaceId,
      property: {
        id: propertyId,
        name: null,
        dataTypeId: null,
        dataTypeName: 'Text',
        renderableTypeId: null,
        renderableTypeName: null,
        format: null,
        isType: null,
      },
      text,
      integer: null,
      float: null,
      point: null,
      boolean: null,
      time: null,
      language: null,
      unit: null,
      datetime: null,
      date: null,
      decimal: null,
      schedule: null,
    });
    const rawRelation = (n: number, typeId: string, toId: string) => ({
      id: n.toString(16).padStart(32, '0'),
      spaceId: AUTHOR,
      position: null,
      verified: null,
      entityId: (n + 100).toString(16).padStart(32, '0'),
      fromEntity: { id: FLAG_ID, name: null },
      toEntity: { id: toId, name: null, types: [], valuesList: [] },
      toSpaceId: null,
      type: { id: typeId, name: null },
    });
    /** A flag as the comment query returns it, with `flood` values another space wrote onto it. */
    const rawFlag = (flood: number) => ({
      id: FLAG_ID,
      name: null,
      description: null,
      types: [],
      spaceIds: [AUTHOR, PLAIN_AUTHOR],
      createdAt: '1745600000',
      valuesList: [
        rawValue(AUTHOR, MARKDOWN_CONTENT_PROPERTY_ID, 'Note'),
        rawValue(AUTHOR, WEB_URL_PROPERTY_ID, URL),
        rawValue(AUTHOR, QUOTE_PROPERTY_ID, 'wages rose 10%'),
        ...Array.from({ length: flood }, (_, i) => rawValue(PLAIN_AUTHOR, MARKDOWN_CONTENT_PROPERTY_ID, `spam ${i}`)),
      ],
      relationsList: [
        rawRelation(1, TYPES_PROPERTY_ID, COMMENT_TYPE_ID),
        rawRelation(2, REPLY_TO_PROPERTY_ID, CLAIM),
        rawRelation(3, STANCE_PROPERTY_ID, STANCE_ENTITY_IDS.Dispute),
      ],
    });
    const load = async (flood: number) => {
      const entity = EntityDecoder.decode(rawFlag(flood));
      expect(entity).not.toBeNull();
      vi.mocked(getCommentEntitiesViaReplyRelations).mockReturnValue(Effect.succeed([entity!]));
      vi.mocked(fetchPersonalSpaceIds).mockResolvedValue(new Set([AUTHOR, PLAIN_AUTHOR]));
      const [comment] = await fetchCommentEntitiesForTarget(CLAIM);
      return comment!;
    };

    it('still reads a flag another space wrote 100 values onto', async () => {
      const comment = await load(100);
      expect(comment.flag?.stance).toBe('Dispute');
      expect(comment.markdownContent).toBe('Note');
    });

    it('shows a plain comment once a flood fills the 1,000-value list', async () => {
      expect((await load(1_000 - 3)).flag).toBeUndefined();
    });
  });
});
