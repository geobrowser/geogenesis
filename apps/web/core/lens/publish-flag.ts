import { isRevertedUserOperationError } from '@geogenesis/auth/account';
import type { Op } from '@geoprotocol/geo-sdk/lite';

import { Duration, Effect, Either, Schedule } from 'effect';

import { TransactionWriteFailedError } from '~/core/errors';

import type { FlagDraft } from './draft';
import { type ExistingEntity, type LinkTarget, buildFlagOps, flagName, flagReplyTarget } from './flag-edits';
import { LENS_ONTOLOGY_READY } from './ontology';

export class FlagOntologyNotReadyError extends Error {
  constructor() {
    super("Flags can't be published yet: their properties aren't in Geo's root space.");
    this.name = 'FlagOntologyNotReadyError';
  }
}

export type PublishFlagDeps = {
  /** An existing reusable source for a link (the reader's space or a public one), or null. */
  findSource: (url: string, viewerSpaceId: string) => Promise<ExistingEntity | null>;
  /** Uploads the edit and returns the transaction to send. */
  publishEdit: (edit: {
    name: string;
    spaceId: string;
    ops: Op[];
  }) => Promise<{ to: `0x${string}`; calldata: `0x${string}` }>;
  /** Sends the transaction from the reader's smart account. */
  send: (call: { to: `0x${string}`; data: `0x${string}` }) => Promise<unknown>;
  /** Tests pass false to skip the placeholder check. */
  requireOntology?: boolean;
};

export type PublishedFlag = {
  /** The flag entity, as minted by the extension. */
  id: string;
  /** The author's personal space, where the flag lives. */
  spaceId: string;
  /** What it replies to: its claim, or the page's Article. */
  replyTo: ExistingEntity;
};

// A reverted UserOperation was included and had no effect: sending it again reverts again.
function retrySchedule(maxDuration: Duration.DurationInput) {
  return Schedule.exponential('100 millis').pipe(
    Schedule.jittered,
    Schedule.compose(Schedule.elapsed),
    Schedule.whileOutput(Duration.lessThanOrEqualTo(Duration.decode(maxDuration))),
    Schedule.whileInput((error: unknown) => !isRevertedUserOperationError(error))
  );
}

async function target(url: string, personalSpaceId: string, deps: PublishFlagDeps): Promise<LinkTarget> {
  const existing = await deps.findSource(url, personalSpaceId);
  return existing ? { kind: 'existing', entity: existing } : { kind: 'new' };
}

/**
 * Publishes one flag to the reader's personal space. Every id comes from the draft, so calling this
 * again for the same draft rewrites the same entities and relations. Throws on failure.
 */
export async function publishFlag(
  draft: FlagDraft,
  personalSpaceId: string,
  deps: PublishFlagDeps
): Promise<PublishedFlag> {
  if ((deps.requireOntology ?? true) && !LENS_ONTOLOGY_READY) throw new FlagOntologyNotReadyError();

  // A lookup that fails throws: without its answer the publish could duplicate a source.
  const [page, ...sources] = await Promise.all([
    draft.claim ? Promise.resolve<LinkTarget>({ kind: 'new' }) : target(draft.page.url, personalSpaceId, deps),
    ...draft.sources.map(source => target(source.url, personalSpaceId, deps)),
  ]);
  const ops = buildFlagOps({ draft, personalSpaceId, page: page!, sources });

  const publish = Effect.gen(function* () {
    const edit = yield* Effect.retry(
      Effect.tryPromise({
        try: () => deps.publishEdit({ name: `Flag: ${flagName(draft.note)}`, spaceId: personalSpaceId, ops }),
        catch: error => new TransactionWriteFailedError('IPFS upload failed', { cause: error }),
      }),
      retrySchedule(Duration.minutes(1))
    );
    yield* Effect.retry(
      Effect.tryPromise({
        try: () => deps.send({ to: edit.to, data: edit.calldata }),
        catch: error => new TransactionWriteFailedError('Transaction failed', { cause: error }),
      }),
      retrySchedule(Duration.seconds(10))
    );
  });
  const result = await Effect.runPromise(Effect.either(publish));
  if (Either.isLeft(result)) throw result.left;

  return { id: draft.flagId, spaceId: personalSpaceId, replyTo: flagReplyTarget(draft, page!, personalSpaceId) };
}
