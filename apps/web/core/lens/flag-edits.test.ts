import { ContentIds, SystemIds } from '@geoprotocol/geo-sdk/lite';

import { describe, expect, it } from 'vitest';

import { ARTICLE_TYPE_ID, TWEET_TYPE_ID } from '~/core/topics/ontology';
import { getCommentName } from '~/core/utils/comment-name';

import { parseFlagDraft, readStoredAnchor } from './draft';
import { REPLY_TO_POSITION, buildFlagOps, flagReplyTarget } from './flag-edits';
import { lensRelationIds, readerLinkId } from './ids';
import {
  PAGE_TITLE_PROPERTY_ID,
  QUOTE_PROPERTY_ID,
  STANCE_ENTITY_IDS,
  STANCE_PROPERTY_ID,
  TEXT_AFTER_PROPERTY_ID,
  TEXT_ANCHOR_PROPERTY_ID,
  TEXT_BEFORE_PROPERTY_ID,
} from './ontology';
import { CLAIM, EXACT_ANCHOR, testDraft, testWire } from './test-draft';

const SPACE = '66666666666666666666666666666666';
const OTHER_SPACE = '88888888888888888888888888888888';
const PAGE_ID = readerLinkId(SPACE, 'https://news.example.com/story?id=7');
const SOURCE_ID = readerLinkId(SPACE, 'https://stats.example.org/wages');
const build = (draft = testDraft(), personalSpaceId = SPACE) => readable(buildFlagOps({ draft, personalSpaceId }));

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
    const ops = build(draft);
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
    });
    expect(flag.values).not.toHaveProperty(STANCE_PROPERTY_ID);
    expect(relations(ops, STANCE_PROPERTY_ID, draft.flagId).map(r => r.to)).toEqual([STANCE_ENTITY_IDS.Dispute]);
    expect(relations(build(testDraft({ label: 'Context' })), STANCE_PROPERTY_ID, draft.flagId).map(r => r.to)).toEqual([
      STANCE_ENTITY_IDS.Context,
    ]);
    expect(JSON.parse(flag.values[TEXT_ANCHOR_PROPERTY_ID] as string)).toEqual({
      v: 1,
      quote: { raised: draft.anchor.quote.raised },
      prefix: { raised: draft.anchor.prefix.raised },
      suffix: { raised: draft.anchor.suffix.raised },
    });
    expect(relations(ops, SystemIds.TYPES_PROPERTY, draft.flagId).map(r => r.to)).toEqual([ContentIds.COMMENT_TYPE]);
  });

  it('stores the cleaned page address as the flag’s Web URL, the same as its page Article’s', () => {
    const draft = testDraft({
      page: { url: 'https://news.example.com/story?utm_source=x&id=7#top', title: 'Wages rose last year' },
    });
    const ops = build(draft);

    expect(entity(ops, draft.flagId)!.values[ContentIds.WEB_URL_PROPERTY]).toBe('https://news.example.com/story?id=7');
    expect(entity(ops, PAGE_ID)!.values[ContentIds.WEB_URL_PROPERTY]).toBe('https://news.example.com/story?id=7');
  });

  it('lowercases an X post’s username in the flag, its page Article and a matching source', () => {
    const url = 'https://twitter.com/GeoBrowser/status/123?s=20';
    const draft = parseFlagDraft(testWire({ page: { url, title: '' }, sources: [url] }))!;
    const clean = 'https://x.com/geobrowser/status/123';
    const ops = build(draft);
    const page = readerLinkId(SPACE, clean);

    expect(entity(ops, draft.flagId)!.values[ContentIds.WEB_URL_PROPERTY]).toBe(clean);
    expect(entity(ops, page)!.values[ContentIds.WEB_URL_PROPERTY]).toBe(clean);
    // The page and its source are one Article.
    expect(relations(ops, ContentIds.SOURCES_PROPERTY, draft.flagId).map(r => r.to)).toEqual([page]);
  });

  it('replies to the claim when there is one, and creates no page Article', () => {
    const draft = testDraft({ claim: CLAIM });
    const ops = build(draft);

    expect(relations(ops, SystemIds.REPLY_TO_PROPERTY)).toMatchObject([
      { from: draft.flagId, to: CLAIM.entityId, toSpace: CLAIM.spaceId },
    ]);
    expect(entity(ops, PAGE_ID)).toBeUndefined();
  });

  it('with no claim, replies to a new Article for the page in the reader’s space', () => {
    const draft = testDraft();
    const ops = build(draft);

    expect(relations(ops, SystemIds.REPLY_TO_PROPERTY)).toMatchObject([
      { from: draft.flagId, to: PAGE_ID, toSpace: SPACE },
    ]);
    expect(entity(ops, PAGE_ID)!.values).toEqual({
      [SystemIds.NAME_PROPERTY]: draft.page.title,
      [ContentIds.WEB_URL_PROPERTY]: draft.page.url,
    });
    expect(relations(ops, SystemIds.TYPES_PROPERTY, PAGE_ID).map(r => r.to)).toEqual([
      'a2a5ed0cacef46b1835de457956ce915',
    ]);
  });

  it('links each source to an Article in the reader’s space, named by its host', () => {
    const draft = testDraft({ sources: ['https://stats.example.org/wages', 'https://other.example.org/a'] });
    const other = readerLinkId(SPACE, 'https://other.example.org/a');
    const ops = build(draft);

    expect(relations(ops, ContentIds.SOURCES_PROPERTY, draft.flagId)).toMatchObject([
      { to: SOURCE_ID, toSpace: SPACE },
      { to: other, toSpace: SPACE },
    ]);
    expect(entity(ops, SOURCE_ID)!.values).toEqual({
      [SystemIds.NAME_PROPERTY]: 'stats.example.org',
      [ContentIds.WEB_URL_PROPERTY]: 'https://stats.example.org/wages',
    });
  });

  it('gives the same ops, relation ids included, every time: a retry rewrites instead of duplicating', () => {
    const first = build();
    expect(build()).toEqual(first);

    const reply = relations(first, SystemIds.REPLY_TO_PROPERTY)[0]!;
    expect({ id: reply.id, entityId: reply.entity }).toEqual(
      lensRelationIds(testDraft().flagId, SystemIds.REPLY_TO_PROPERTY, PAGE_ID)
    );
  });

  it('shares the page Article and a source across one reader’s flags, and not across readers', () => {
    const one = build(testDraft());
    const two = build(testDraft({ draftKey: 'Zz3v9QpZr2Lw8aT1mNo7Rt', flagId: 'f'.repeat(32) }));
    expect(relations(two, SystemIds.REPLY_TO_PROPERTY)[0]!.to).toBe(relations(one, SystemIds.REPLY_TO_PROPERTY)[0]!.to);
    expect(relations(two, ContentIds.SOURCES_PROPERTY)[0]!.to).toBe(SOURCE_ID);

    const otherReader = build(testDraft(), OTHER_SPACE);
    expect(relations(otherReader, SystemIds.REPLY_TO_PROPERTY)[0]!.to).not.toBe(PAGE_ID);
  });

  it('writes one Article for a link that is both the page and a source', () => {
    const draft = testDraft({ sources: ['https://news.example.com/story?id=7'] });
    const ops = build(draft);
    expect(relations(ops, ContentIds.SOURCES_PROPERTY)[0]!.to).toBe(PAGE_ID);
    expect(ops.filter(op => op.type === 'entity' && op.id === PAGE_ID)).toHaveLength(1);
    expect(relations(ops, SystemIds.TYPES_PROPERTY, PAGE_ID)).toHaveLength(1);
    expect(entity(ops, PAGE_ID)!.values[SystemIds.NAME_PROPERTY]).toBe(draft.page.title);
  });

  it('keys the page Article by the normalised address', () => {
    const tracked = testDraft({
      page: { ...testDraft().page, url: 'https://news.example.com/story?id=7&utm_source=x' },
    });
    expect(relations(build(tracked), SystemIds.REPLY_TO_PROPERTY)[0]!.to).toBe(PAGE_ID);
  });

  it('leaves the page title out when there is none', () => {
    const draft = testDraft({ page: { ...testDraft().page, title: '' } });
    const ops = build(draft);
    expect(entity(ops, draft.flagId)!.values).not.toHaveProperty(PAGE_TITLE_PROPERTY_ID);
    expect(entity(ops, PAGE_ID)!.values[SystemIds.NAME_PROPERTY]).toBe('news.example.com');
  });
});

describe('buildFlagOps, as Geo writes comments and sources', () => {
  it('gives Reply to a position, as the SDK’s comments do', () => {
    const ops = build();
    expect(relations(ops, SystemIds.REPLY_TO_PROPERTY)[0]!.position).toBe(REPLY_TO_POSITION);
  });

  it('types an X post source as a Tweet and anything else as an Article', () => {
    const tweet = 'https://x.com/geo/status/123';
    const ops = build(testDraft({ sources: [tweet, 'https://a.example/1'] }));
    expect(relations(ops, SystemIds.TYPES_PROPERTY, readerLinkId(SPACE, tweet)).map(r => r.to)).toEqual([
      TWEET_TYPE_ID,
    ]);
    expect(relations(ops, SystemIds.TYPES_PROPERTY, readerLinkId(SPACE, 'https://a.example/1')).map(r => r.to)).toEqual(
      [ARTICLE_TYPE_ID]
    );
  });

  it('names the flag as Geo names comments', () => {
    const draft = testDraft({ note: '**Bold** claim about\nwages that runs long' });
    const ops = build(draft);
    expect(entity(ops, draft.flagId)!.values[SystemIds.NAME_PROPERTY]).toBe(getCommentName(draft.note));
  });
});

describe('flagReplyTarget', () => {
  it('is the claim, or the page Article in the reader’s space', () => {
    expect(flagReplyTarget(testDraft({ claim: CLAIM }), SPACE)).toEqual({
      entityId: CLAIM.entityId,
      spaceId: CLAIM.spaceId,
    });
    expect(flagReplyTarget(testDraft(), SPACE)).toEqual({ entityId: PAGE_ID, spaceId: SPACE });
  });
});

describe('the page’s exact words', () => {
  it('publish Quote, Text before and Text after unchanged, and rebuild the anchor exactly', () => {
    const draft = parseFlagDraft(testWire({ anchor: EXACT_ANCHOR }))!;
    expect(draft.anchor).toEqual(EXACT_ANCHOR);

    const flag = entity(build(draft), draft.flagId)!;
    expect(flag.values[QUOTE_PROPERTY_ID]).toBe('January 2025 \u2014 while x2');
    expect(flag.values[TEXT_BEFORE_PROPERTY_ID]).toBe('The \u201coffice\u201d \ufb01gures, caf\u00e9 notes, ');
    expect(flag.values[TEXT_AFTER_PROPERTY_ID]).toBe(' ministers said \ufffd.\nNext block');
    // The words live once, in the three texts; Text anchor holds only the version and spans.
    expect(flag.values[TEXT_ANCHOR_PROPERTY_ID]).not.toContain('January');
    expect(
      readStoredAnchor({
        quote: flag.values[QUOTE_PROPERTY_ID] as string,
        textBefore: flag.values[TEXT_BEFORE_PROPERTY_ID] as string,
        textAfter: flag.values[TEXT_AFTER_PROPERTY_ID] as string,
        textAnchor: flag.values[TEXT_ANCHOR_PROPERTY_ID] as string,
      })
    ).toEqual(EXACT_ANCHOR);
  });

  it('rebuilds nothing from values that don’t fit together', () => {
    const values = { quote: 'ab', textBefore: '', textAfter: '', textAnchor: '' };
    const spans = (quote: unknown) =>
      JSON.stringify({ v: 1, quote: { raised: quote }, prefix: { raised: [] }, suffix: { raised: [] } });
    expect(readStoredAnchor({ ...values, textAnchor: spans([[0, 1, 'sup']]) })).toMatchObject({ v: 1 });
    expect(readStoredAnchor({ ...values, textAnchor: spans([[0, 9, 'sup']]) })).toBeNull();
    expect(readStoredAnchor({ ...values, textAnchor: 'not json' })).toBeNull();
    expect(readStoredAnchor({ ...values, textAnchor: JSON.stringify({ v: 2 }) })).toBeNull();
  });
});
