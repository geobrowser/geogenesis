'use client';

import * as React from 'react';

import { useGeoProfile } from '~/core/hooks/use-geo-profile';
import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import { usePrivySignIn } from '~/core/hooks/use-privy-sign-in';
import { checkClaim } from '~/core/lens/claim-check';
import type { FlagDraft, StoredText } from '~/core/lens/draft';
import {
  type LensChannel,
  PROTOCOL_VERSION,
  chromeChannel,
  forgetHandoff,
  report,
  reportPublished,
  requestDraft,
  takeHandoff,
} from '~/core/lens/handoff';
import { FlagOntologyNotReadyError } from '~/core/lens/publish-flag';
import { FlagSpaceNotReadyError, usePublishFlag } from '~/core/lens/use-publish-flag';
import { type InvalidReason, initialWindowState, reduceWindow } from '~/core/lens/window-state';
import { usePendingPersonalSpace } from '~/core/state/pending-personal-space';
import { toUserFacingError } from '~/core/utils/error-diagnostics';
import { NavUtils } from '~/core/utils/utils';
import { useAccountAddress } from '~/core/wallet/account-readiness';
import { usePrivy } from '~/core/wallet/auth-hooks';

import { Button } from '~/design-system/button';

const INVALID_COPY: Record<InvalidReason, string> = {
  missing: 'Open the flag again from Geo Lens.',
  'unknown-extension': "This link didn't come from Geo Lens.",
  unreachable: "Geo Lens didn't answer. Open the flag again from the extension in Chrome.",
  refused: 'This flag was already opened or has expired. Open it again from Geo Lens.',
  malformed: "Geo Lens sent a flag this page can't read. Update the extension and try again.",
  'claim-missing': "The claim this flag is about isn't in Geo. Pick the claim again in Geo Lens.",
  'claim-wrong-space':
    "The claim this flag is about isn't in the space Geo Lens named. Pick the claim again in Geo Lens.",
  'claim-unavailable': "Couldn't check the claim in Geo. Open the flag again from Geo Lens.",
};

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h2 className="text-metadataMedium text-grey-04">{label}</h2>
      {children}
    </section>
  );
}

/** Stored text with its raised and lowered runs drawn as such: 10⁶ must not read as 106. */
function Raised({ text }: { text: StoredText }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const [start, end, kind] of text.raised) {
    if (start > at) parts.push(text.text.slice(at, start));
    const run = text.text.slice(start, end);
    parts.push(kind === 'sup' ? <sup key={start}>{run}</sup> : <sub key={start}>{run}</sub>);
    at = end;
  }
  parts.push(text.text.slice(at));
  return <>{parts}</>;
}

/** Everything the flag publishes, as the extension sent it. Text only: nothing here is a live link. */
function DraftPreview({ draft }: { draft: FlagDraft }) {
  const { quote, prefix, suffix } = draft.anchor;
  return (
    <div className="flex flex-col gap-4">
      <Section label={draft.label === 'Dispute' ? 'Dispute' : 'Add context'}>
        <p className="text-body break-words whitespace-pre-wrap" data-testid="lens-note">
          {draft.note}
        </p>
      </Section>
      <Section label="Quote">
        <blockquote
          className="max-h-48 overflow-y-auto rounded-lg border border-grey-02 p-3 text-quote break-words whitespace-pre-wrap"
          data-testid="lens-quote"
        >
          <span className="text-grey-04">
            <Raised text={prefix} />
          </span>
          <mark className="bg-yellow-100 text-text">
            <Raised text={quote} />
          </mark>
          <span className="text-grey-04">
            <Raised text={suffix} />
          </span>
        </blockquote>
        <p className="text-footnote text-grey-04">The highlighted words and the grey text around them are published.</p>
      </Section>
      <Section label="Page">
        {draft.page.title ? <p className="text-bodySemibold break-words">{draft.page.title}</p> : null}
        <p className="text-metadata break-all text-grey-04" data-testid="lens-page-url">
          {draft.page.url}
        </p>
      </Section>
      {draft.claim ? (
        <Section label="Claim">
          <p className="text-body break-words" data-testid="lens-claim">
            {draft.claim.name}
          </p>
        </Section>
      ) : null}
      <Section label={draft.sources.length === 1 ? 'Source' : 'Sources'}>
        {draft.sources.length === 0 ? (
          <p className="text-metadata text-grey-04">No sources</p>
        ) : (
          <ul className="flex flex-col gap-1" data-testid="lens-sources">
            {draft.sources.map(source => (
              <li key={source} className="text-metadata break-all">
                {source}
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

/**
 * The window Geo Lens opens to publish a flag (GEO-3904). It takes the draft from the extension,
 * shows exactly what becomes public, and publishes it to the reader's personal space on confirm.
 */
export function PublishWindow({ channelFor = chromeChannel }: { channelFor?: (extensionId: string) => LensChannel }) {
  const [state, dispatch] = React.useReducer(reduceWindow, initialWindowState);
  const handoffRef = React.useRef<{ nonce: string; channel: LensChannel } | null>(null);

  const { ready, authenticated } = usePrivy();
  const signIn = usePrivySignIn(undefined, { redirectTo: '/lens/publish' });
  const address = useAccountAddress();
  const { profile } = useGeoProfile(address ?? undefined);
  const { personalSpaceId, isRegistered } = usePersonalSpaceId();
  const { isPending: spaceBeingCreated } = usePendingPersonalSpace();
  const publish = usePublishFlag();

  const spaceId = authenticated && isRegistered && personalSpaceId ? personalSpaceId : null;

  // Once per page load, StrictMode's second effect included: the extension counts each delivery.
  const started = React.useRef(false);
  React.useEffect(() => {
    if (started.current) return;
    started.current = true;
    const start = takeHandoff(window);
    if (start.kind === 'invalid') {
      dispatch({ type: 'invalid', reason: start.reason });
      return;
    }
    const channel = channelFor(start.handoff.extensionId);
    handoffRef.current = { nonce: start.handoff.nonce, channel };
    requestDraft(channel, start.handoff.nonce).then(
      async reply => {
        if (reply.kind !== 'draft') {
          dispatch({ type: 'invalid', reason: reply.kind === 'refused' ? 'refused' : 'malformed' });
          return;
        }
        const { draft } = reply;
        if (!draft.claim) {
          dispatch({ type: 'draft', draft });
          return;
        }
        // The claim shown is the graph's, never the extension's word for it.
        const check = await checkClaim(draft.claim);
        if (check.kind === 'ok') dispatch({ type: 'draft', draft: { ...draft, claim: check.claim } });
        else dispatch({ type: 'invalid', reason: `claim-${check.kind}` });
      },
      () => dispatch({ type: 'invalid', reason: 'unreachable' })
    );
  }, [channelFor]);

  // A press made while the personal space was still being set up publishes once it is ready.
  const waitingForSpace = state.kind === 'review' && state.phase.kind === 'waiting-for-space';
  React.useEffect(() => {
    if (waitingForSpace && spaceId) dispatch({ type: 'space-ready' });
  }, [waitingForSpace, spaceId]);

  const publishing = state.kind === 'review' && state.phase.kind === 'publishing';
  const draft = state.kind === 'review' ? state.draft : null;
  // Reads the current draft without making it a reason to publish again.
  const startPublish = React.useEffectEvent(() => {
    if (!draft) return;
    const handoff = handoffRef.current;
    publish(draft).then(
      flag => {
        dispatch({ type: 'publish-succeeded', flag });
        forgetHandoff(window);
        if (handoff)
          void reportPublished(handoff.channel, {
            type: 'published',
            v: PROTOCOL_VERSION,
            nonce: handoff.nonce,
            id: flag.id,
            spaceId: flag.spaceId,
          });
      },
      (error: unknown) => {
        const message =
          error instanceof FlagOntologyNotReadyError || error instanceof FlagSpaceNotReadyError
            ? error.message
            : toUserFacingError(error, "Couldn't publish: ").message;
        dispatch({ type: 'publish-failed', message });
        if (handoff)
          void report(handoff.channel, {
            type: 'failed',
            v: PROTOCOL_VERSION,
            nonce: handoff.nonce,
            reason: error instanceof Error ? error.name : 'Error',
          });
      }
    );
  });
  // Once per publishing phase.
  React.useEffect(() => {
    if (publishing) startPublish();
  }, [publishing]);

  const cancel = () => {
    dispatch({ type: 'cancelled' });
    const handoff = handoffRef.current;
    forgetHandoff(window);
    // The extension closes the window when it hears this, and treats a closed window as cancelled.
    if (handoff) void report(handoff.channel, { type: 'cancelled', v: PROTOCOL_VERSION, nonce: handoff.nonce });
  };

  return (
    <main
      className="mx-auto flex min-h-[100dvh] w-full max-w-[520px] flex-col gap-5 p-5"
      data-testid="lens-publish-window"
    >
      <h1 className="text-mediumTitle">Publish a flag</h1>

      {state.kind === 'connecting' ? (
        <p className="text-body text-grey-04" role="status">
          Getting your flag from Geo Lens…
        </p>
      ) : null}

      {state.kind === 'invalid' ? (
        <p className="text-body" role="alert" data-testid="lens-invalid" data-reason={state.reason}>
          {INVALID_COPY[state.reason]}
        </p>
      ) : null}

      {state.kind === 'cancelled' ? (
        <p className="text-body" role="status" data-testid="lens-cancelled">
          Cancelled. Nothing was published. You can close this window.
        </p>
      ) : null}

      {state.kind === 'published' ? (
        <div className="flex flex-col gap-3" role="status" data-testid="lens-published">
          <p className="text-bodySemibold">Published</p>
          <a
            className="text-textLink underline"
            href={NavUtils.toEntity(state.flag.replyTo.spaceId, state.flag.replyTo.entityId)}
            target="_blank"
            rel="noopener"
          >
            {state.draft.claim ? 'See it under the claim in Geo' : 'See it in Geo'}
          </a>
        </div>
      ) : null}

      {state.kind === 'review' ? (
        <>
          <DraftPreview draft={state.draft} />

          <p className="text-metadata text-grey-04" data-testid="lens-author">
            {authenticated
              ? `Published publicly under ${profile?.name ?? 'your Geo account'}, in your personal space.`
              : 'Published publicly under your Geo account, in your personal space.'}
          </p>

          {state.phase.kind === 'failed' ? (
            <p className="text-body text-red-01" role="alert" data-testid="lens-error">
              {state.phase.message}
            </p>
          ) : null}

          {state.phase.kind === 'waiting-for-space' ? (
            <p className="text-body text-grey-04" role="status">
              {spaceBeingCreated
                ? 'Setting up your personal space. Your flag publishes when it is ready.'
                : 'Finish setting up your Geo account. Your flag publishes when it is ready.'}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={cancel} disabled={state.phase.kind === 'publishing'}>
              Cancel
            </Button>
            {!ready ? null : authenticated ? (
              <Button
                onClick={() => dispatch({ type: 'publish-pressed', spaceReady: spaceId !== null })}
                disabled={state.phase.kind === 'publishing' || state.phase.kind === 'waiting-for-space'}
              >
                {state.phase.kind === 'publishing'
                  ? 'Publishing…'
                  : state.phase.kind === 'failed'
                    ? 'Try again'
                    : 'Publish'}
              </Button>
            ) : (
              <Button onClick={() => signIn()}>Sign in to publish</Button>
            )}
          </div>
        </>
      ) : null}
    </main>
  );
}
