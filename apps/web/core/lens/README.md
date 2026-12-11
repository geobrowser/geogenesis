# Geo Lens (web side)

The `/lens/publish` window publishes a Geo Lens flag to the reader's personal space. It is hidden unless `NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED` is `true`, and it can't publish until `LENS_ONTOLOGY_READY` in `ontology.ts` is true. The handoff with the extension is in `handoff-protocol.md`.

A flag is a Comment entity. It holds:

- the page's Web URL and title
- the quote and its context
- a Stance relation to the Context or Dispute entity
- Sources
- a Reply to relation to the claim, or to the page's Article when there is no claim

Quote, Text before and Text after are the page's exact words (dashes, curly quotes and ligatures kept); the extension folds them only when matching.

## Rebuilding the anchor

Text anchor holds only the version and the raised spans, so the words are stored once:

```json
{ "v": 1, "quote": { "raised": [[27, 29, "sup"]] }, "prefix": { "raised": [] }, "suffix": { "raised": [] } }
```

The extension's StoredAnchor is those four values put back together:

```ts
{
  v: textAnchor.v,
  quote: { text: Quote, raised: textAnchor.quote.raised },
  prefix: { text: TextBefore, raised: textAnchor.prefix.raised },
  suffix: { text: TextAfter, raised: textAnchor.suffix.raised },
}
```

`readStoredAnchor` in `draft.ts` does this and checks the result as the window checks a draft's anchor: spans in order and inside their text. It returns null for values that don't fit.

## Ontology the governance proposal adds

The ids in `ontology.ts` are final: the proposal creates these at exactly those ids. `LENS_ONTOLOGY_READY` stays false until all of them exist in the root space:

- Properties: Quote, Text before, Text after, Page title and Text anchor (text), and Stance (a relation).
- Entities: Context and Dispute, the targets of Stance.

## Articles

Each link a flag uses, as its page or as a source, has one Article in the reader's personal space. Its id comes from the reader's space and the normalised link (`ids.ts`), and its Web URL is that normalised link. A link that is both a flag's page and its source is one Article; it is named after the page's title, and after the link's host when used only as a source. The flag's own Web URL is that same normalised page address, so the flag, its page Article and the extension's lookup agree. Every lens link goes through `lensPageAddress` (`page-address.ts`, exposed as `normaliseLink`): `cleanSourceUrl` plus an X post's username lowercased. Sources "+" still uses plain `cleanSourceUrl`. That never splits an Article: Lens Articles have per-reader ids and never share ids with Sources "+". There is no lookup at publish time: gaia keeps a relation's first target when the same relation id is written again, so a target found by lookup could leave a retry pointing at the wrong entity. One reader shares one Article per link across all their flags. The cost:

- A flag never reuses an Article from a DAO space.
- It never reuses one the reader made with Sources "+", whose ids are random.

Finding flags doesn't depend on the Article (below).

## Notes for part 2 (not built)

- **Lookup index.** Finding a page's flags keys on the flag's own Web URL value, scoped to entities of the Comment type. It does not key on the Reply to target, because a flag on a claim replies to the claim, not to the page.
- **Comment threads.** A flag is a Comment with Reply to, so it counts in that thread's comment count; it renders as a flag (below).

## Showing flags in Geo (`flag-slice.ts`)

Under a claim, a comment shows as a flag (stance, quote, and a link to the page) only when one personal space, the space of its Web URL value, holds the whole flag: exactly one note, Web URL (already normalised by `normaliseLink`), Quote, Stance (Context or Dispute), Types (Comment, and no other type) and Reply to (the one that puts it under this claim), and at most one each of Page title, Text before, Text after and Text anchor. Every text is within the extension's limits (note 2,000, quote 5,000, title and each context 1,000, Text anchor 20,000), with at most 20 Sources. Its author is that space. Anything else shows as a plain comment. If more than one personal space holds a valid slice, it also shows as a plain comment, so someone copying a flag can at most downgrade it in Geo to a plain comment. The extension instead treats each valid (id, personal space) slice as its own flag. The comment query reads at most 1,000 values and 1,000 relations per entity across all spaces (`ENTITY_LIST_LIMIT`), and a capped list could hide a duplicate, so a flag also shows as a plain comment once other spaces flood it past that.
