# Geo Lens (web side)

The `/lens/publish` window publishes a Geo Lens flag to the reader's personal space. It is hidden unless `NEXT_PUBLIC_GEO_LENS_PUBLISH_ENABLED` is `true`, and it can't publish until `LENS_ONTOLOGY_READY` in `ontology.ts` is true. The handoff with the extension is in `handoff-protocol.md`.

A flag is a Comment entity. It holds the page's Web URL, the quote and its context, the stance, Sources, and a Reply to relation to the claim, or to the page's Article when there is no claim. Quote, Text before and Text after are the page's exact words (dashes, curly quotes and ligatures kept); the extension folds them only when matching. Text anchor holds the same anchor as JSON.

Each link a flag uses, as its page or as a source, has one Article in the reader's personal space. Its id comes from the reader's space and the normalised link (`ids.ts`), and its Web URL is that normalised link. A link that is both a flag's page and its source is one Article; it is named after the page's title, and after the link's host when used only as a source. The flag's own Web URL is the page address as sent. There is no lookup at publish time: gaia keeps a relation's first target when the same relation id is written again, so a target found by lookup could leave a retry pointing at the wrong entity. One reader shares one Article per link across all their flags. The cost:

- A flag never reuses an Article from a DAO space.
- It never reuses one the reader made with Sources "+", whose ids are random.

Finding flags doesn't depend on the Article (below).

## Notes for part 2 (not built)

- **Lookup index.** Finding a page's flags keys on the flag's own Web URL value, scoped to entities of the Comment type. It does not key on the Reply to target, because a flag on a claim replies to the claim, not to the page.
- **Comment threads.** A flag is a Comment with Reply to, so for now it also shows as a plain comment in the thread of whatever it replies to, and it counts in that thread's comment count. Part 2 decides how flags render there.
