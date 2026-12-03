import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import { ARTICLE_TYPE_ID, TWEET_TYPE_ID } from '~/core/topics/ontology';
import { getCommentName } from '~/core/utils/comment-name';

import { REPLY_TO_POSITION, buildFlagOps, flagReplyTarget } from './flag-edits';
import { lensRelationIds } from './ids';
import {
  PAGE_TITLE_PROPERTY_ID,
  QUOTE_PROPERTY_ID,
  STANCE_PROPERTY_ID,
  TEXT_AFTER_PROPERTY_ID,
  TEXT_ANCHOR_PROPERTY_ID,
  TEXT_BEFORE_PROPERTY_ID,
} from './ontology';
import { CLAIM, testDraft } from './test-draft';

const SPACE = '66666666666666666666666666666666';
const EXISTING = { entityId: '77777777777777777777777777777777', spaceId: '88888888888888888888888888888888' };

const hex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

type Readable =
  | { type: 'entity'; id: string; values: Record<string, unknown> }
  | {
      type: 'relation';
      id: string;
      entity: string;
      from: string;
      to: string;
      relationType: string;
      toSpace?: string;
      position?: string;
    };

/** The ops in plain hex, to read in assertions. */
function readable(ops: ReturnType<typeof buildFlagOps>): Readable[] {
  return ops.map(op => {
    const o = op as unknown as Record<string, unknown>;
    if (o.type === 'createEntity') {
      const values = Object.fromEntries(
        (o.values as { property: Uint8Array; value: { value: unknown } }[]).map(v => [hex(v.property), v.value.value])
      );
      return { type: 'entity', id: hex(o.id as Uint8Array), values };
    }
    if (o.type === 'createRelation') {
      return {
        type: 'relation',
        id: hex(o.id as Uint8Array),
        entity: hex(o.entity as Uint8Array),
        from: hex(o.from as Uint8Array),
        to: hex(o.to as Uint8Array),
        relationType: hex(o.relationType as Uint8Array),
        ...(o.toSpace ? { toSpace: hex(o.toSpace as Uint8Array) } : {}),
        ...(o.position ? { position: o.position as string } : {}),
      };
    }
    throw new Error(`Unexpected op ${String(o.type)}`);
  });
}

const relations = (ops: Readable[], type: string, from?: string) =>
  ops.filter(
    (op): op is Extract<Readable, { type: 'relation' }> =>
      op.type === 'relation' && op.relationType === type && (from === undefined || op.from === from)
  );
const entity = (ops: Readable[], id: string) =>
  ops.find((op): op is Extract<Readable, { type: 'entity' }> => op.type === 'entity' && op.id === id);

describe('buildFlagOps', () => {
  it('writes the flag as a Comment with the flag properties', () => {
    const draft = testDraft();
    const ops = readable(
      buildFlagOps({ draft, personalSpaceId: SPACE, page: { kind: 'new' }, sources: [{ kind: 'new' }] })
    );
    const flag = entity(ops, draft.flagId)!;

    expect(flag.values).toMatchObject({
      [SystemIds.NAME_PROPERTY]: 'The figure is for 20...',
      [SystemIds.MARKDOWN_CONTENT]: draft.note,
      [SystemIds.RESOLVED_PROPERTY]: false,
      [QUOTE_PROPERTY_ID]: draft.anchor.quote.text,
      [TEXT_BEFORE_PROPERTY_ID]: draft.anchor.prefix.text,
      [TEXT_AFTER_PROPERTY_ID]: draft.anchor.suffix.text,
      [ContentIds.WEB_URL_PROPERTY]: draft.page.url,
      [PAGE_TITLE_PROPERTY_ID]: draft.page.title,
      [STANCE_PROPERTY_ID]: 'Dispute',
    });
    expect(JSON.parse(flag.values[TEXT_ANCHOR_PROPERTY_ID] as string)).toEqual(draft.anchor);
    expect(relations(ops, SystemIds.TYPES_PROPERTY, draft.flagId).map(r => r.to)).toEqual([ContentIds.COMMENT_TYPE]);
  });

  it('replies to the claim when there is one, and creates no page Article', () => {
    const draft = testDraft({ claim: CLAIM });
    const ops = readable(
      buildFlagOps({ draft, personalSpaceId: SPACE, page: { kind: 'new' }, sources: [{ kind: 'new' }] })
    );

    expect(relations(ops, SystemIds.REPLY_TO_PROPERTY)).toMatchObject([
      { from: draft.flagId, to: CLAIM.entityId, toSpace: CLAIM.spaceId },
    ]);
    expect(entity(ops, draft.page.entityId)).toBeUndefined();
  });

  it('with no claim, replies to a new Article for the page in the reader’s space', () => {
    const draft = testDraft();
    const ops = readable(
      buildFlagOps({ draft, personalSpaceId: SPACE, page: { kind: 'new' }, sources: [{ kind: 'new' }] })
    );

    expect(relations(ops, SystemIds.REPLY_TO_PROPERTY)).toMatchObject([
      { from: draft.flagId, to: draft.page.entityId, toSpace: SPACE },
    ]);
    expect(entity(ops, draft.page.entityId)!.values).toEqual({
      [SystemIds.NAME_PROPERTY]: draft.page.title,
      [ContentIds.WEB_URL_PROPERTY]: draft.page.url,
    });
    expect(relations(ops, SystemIds.TYPES_PROPERTY, draft.page.entityId).map(r => r.to)).toEqual([
      'a2a5ed0cacef46b1835de457956ce915',
    ]);
  });

  it('with no claim, replies to the page’s existing Article and creates nothing for it', () => {
    const draft = testDraft();
    const ops = readable(
      buildFlagOps({
        draft,
        personalSpaceId: SPACE,
        page: { kind: 'existing', entity: EXISTING },
        sources: [{ kind: 'new' }],
      })
    );

    expect(relations(ops, SystemIds.REPLY_TO_PROPERTY)).toMatchObject([
      { to: EXISTING.entityId, toSpace: EXISTING.spaceId },
    ]);
    expect(entity(ops, draft.page.entityId)).toBeUndefined();
  });

  it('links each source, reusing an existing one and naming a new one by its host', () => {
    const draft = testDraft({
      sources: [
        { url: 'https://stats.example.org/wages', entityId: '33333333333333333333333333333333' },
        { url: 'https://other.example.org/a', entityId: '99999999999999999999999999999999' },
      ],
    });
    const ops = readable(
      buildFlagOps({
        draft,
        personalSpaceId: SPACE,
        page: { kind: 'new' },
        sources: [{ kind: 'new' }, { kind: 'existing', entity: EXISTING }],
      })
    );

    expect(relations(ops, ContentIds.SOURCES_PROPERTY, draft.flagId)).toMatchObject([
      { to: '33333333333333333333333333333333', toSpace: SPACE },
      { to: EXISTING.entityId, toSpace: EXISTING.spaceId },
    ]);
    expect(entity(ops, '33333333333333333333333333333333')!.values[SystemIds.NAME_PROPERTY]).toBe('stats.example.org');
    expect(entity(ops, '99999999999999999999999999999999')).toBeUndefined();
  });

  it('links a source two links resolve to once', () => {
    const draft = testDraft({
      sources: [
        { url: 'https://a.example/1', entityId: '33333333333333333333333333333333' },
        { url: 'https://a.example/1?ref=x', entityId: '99999999999999999999999999999999' },
      ],
    });
    const existing = { kind: 'existing' as const, entity: EXISTING };
    const ops = readable(
      buildFlagOps({ draft, personalSpaceId: SPACE, page: { kind: 'new' }, sources: [existing, existing] })
    );
    expect(relations(ops, ContentIds.SOURCES_PROPERTY)).toHaveLength(1);
  });

  it('gives the same ops, relation ids included, every time: a retry rewrites instead of duplicating', () => {
    const input = {
      draft: testDraft(),
      personalSpaceId: SPACE,
      page: { kind: 'new' as const },
      sources: [{ kind: 'new' as const }],
    };
    const first = readable(buildFlagOps(input));
    expect(readable(buildFlagOps(input))).toEqual(first);

    const reply = relations(first, SystemIds.REPLY_TO_PROPERTY)[0]!;
    expect({ id: reply.id, entityId: reply.entity }).toEqual(
      lensRelationIds(input.draft.flagId, SystemIds.REPLY_TO_PROPERTY, input.draft.page.entityId)
    );
  });

  it('leaves the page title out when there is none', () => {
    const draft = testDraft({ page: { ...testDraft().page, title: '' } });
    const ops = readable(
      buildFlagOps({ draft, personalSpaceId: SPACE, page: { kind: 'new' }, sources: [{ kind: 'new' }] })
    );
    expect(entity(ops, draft.flagId)!.values).not.toHaveProperty(PAGE_TITLE_PROPERTY_ID);
    expect(entity(ops, draft.page.entityId)!.values[SystemIds.NAME_PROPERTY]).toBe('news.example.com');
  });

  it('needs one target per source', () => {
    expect(() =>
      buildFlagOps({ draft: testDraft(), personalSpaceId: SPACE, page: { kind: 'new' }, sources: [] })
    ).toThrow();
  });
});

describe('buildFlagOps, as Geo writes comments and sources', () => {
  it('gives Reply to a position, as the SDK’s comments do', () => {
    const ops = readable(
      buildFlagOps({ draft: testDraft(), personalSpaceId: SPACE, page: { kind: 'new' }, sources: [{ kind: 'new' }] })
    );
    expect(relations(ops, SystemIds.REPLY_TO_PROPERTY)[0]!.position).toBe(REPLY_TO_POSITION);
  });

  it('types a new X post source as a Tweet and anything else as an Article', () => {
    const tweet = 'https://x.com/geo/status/123';
    const draft = testDraft({
      sources: [
        { url: tweet, entityId: '33333333333333333333333333333333' },
        { url: 'https://a.example/1', entityId: '99999999999999999999999999999999' },
      ],
    });
    const ops = readable(
      buildFlagOps({
        draft,
        personalSpaceId: SPACE,
        page: { kind: 'new' },
        sources: [{ kind: 'new' }, { kind: 'new' }],
      })
    );
    expect(relations(ops, SystemIds.TYPES_PROPERTY, '33333333333333333333333333333333').map(r => r.to)).toEqual([
      TWEET_TYPE_ID,
    ]);
    expect(relations(ops, SystemIds.TYPES_PROPERTY, '99999999999999999999999999999999').map(r => r.to)).toEqual([
      ARTICLE_TYPE_ID,
    ]);
  });

  it('names the flag as Geo names comments', () => {
    const draft = testDraft({ note: '**Bold** claim about\nwages that runs long' });
    const ops = readable(
      buildFlagOps({ draft, personalSpaceId: SPACE, page: { kind: 'new' }, sources: [{ kind: 'new' }] })
    );
    expect(entity(ops, draft.flagId)!.values[SystemIds.NAME_PROPERTY]).toBe(getCommentName(draft.note));
  });
});

describe('flagReplyTarget', () => {
  it('is the claim, the existing Article, or the new one in the reader’s space', () => {
    expect(flagReplyTarget(testDraft({ claim: CLAIM }), { kind: 'new' }, SPACE)).toEqual({
      entityId: CLAIM.entityId,
      spaceId: CLAIM.spaceId,
    });
    expect(flagReplyTarget(testDraft(), { kind: 'existing', entity: EXISTING }, SPACE)).toEqual(EXISTING);
    expect(flagReplyTarget(testDraft(), { kind: 'new' }, SPACE)).toEqual({
      entityId: testDraft().page.entityId,
      spaceId: SPACE,
    });
  });
});
