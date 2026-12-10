'use client';

import * as React from 'react';

import { useGeoProfile } from '~/core/hooks/use-geo-profile';
import { usePersonalSpaceId } from '~/core/hooks/use-personal-space-id';
import { usePrivySignIn } from '~/core/hooks/use-privy-sign-in';
import { checkClaim } from '~/core/lens/claim-check';
import type { FlagDraft, StoredText } from '~/core/lens/draft';
import {
  type EndReason,
  type LensChannel,
  PROTOCOL_VERSION,
  bindAccount,
  chromeChannel,
  forgetHandoff,
  markAttempted,
  report,
  reportPublished,
  requestDraft,
  takeHandoff,
  wasAttempted,
} from '~/core/lens/handoff';
import { FlagOntologyNotReadyError } from '~/core/lens/publish-flag';
import { FlagSignerChangedError, FlagSpaceNotReadyError, usePublishFlag } from '~/core/lens/use-publish-flag';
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

const WRONG_ACCOUNT = 'This flag was started under another Geo account. Sign in to that account to publish it.';
const NOT_BOUND = "Geo Lens didn't confirm this flag, so nothing was published. Try again.";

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

  // Set once a write starts, and kept across a reload: from then on the flag may land, so a cancel
  // can't say nothing was published.
  const attempted = React.useRef(false);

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
    attempted.current = wasAttempted(window, start.handoff.nonce);
    // A delivered draft that can't be shown ends the handoff, so the extension isn't left checking.
    const endDelivered = (reason: EndReason) => {
      dispatch({ type: 'invalid', reason });
      forgetHandoff(window);
      void report(channel, {
        type: 'cancelled',
        v: PROTOCOL_VERSION,
        nonce: start.handoff.nonce,
        attempted: attempted.current,
        reason,
      });
    };
    requestDraft(channel, start.handoff.nonce).then(
      async reply => {
        if (reply.kind === 'refused') {
          dispatch({ type: 'invalid', reason: 'refused' });
          return;
        }
        if (reply.kind === 'malformed') {
          endDelivered('malformed');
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
        else endDelivered(`claim-${check.kind}`);
      },
      () => dispatch({ type: 'invalid', reason: 'unreachable' })
    );
  }, [channelFor]);

  const phase = state.kind === 'review' ? state.phase : null;

  // A press made while the personal space was still being set up binds once it is ready.
  const waitingForSpace = phase?.kind === 'waiting-for-space';
  React.useEffect(() => {
    if (waitingForSpace && spaceId) dispatch({ type: 'space-ready', spaceId });
  }, [waitingForSpace, spaceId]);

  // The press counts only for the account it was made with: another signer or space needs a new one.
  const pressedSigner = phase?.kind === 'waiting-for-space' || phase?.kind === 'binding' ? phase.signer : null;
  const pressedSpace = phase?.kind === 'binding' ? phase.spaceId : null;
  React.useEffect(() => {
    if (pressedSigner === null) return;
    const otherSigner = address?.toLowerCase() !== pressedSigner.toLowerCase();
    const otherSpace = pressedSpace !== null && spaceId !== pressedSpace;
    if (otherSigner || otherSpace) dispatch({ type: 'signer-changed' });
  }, [pressedSigner, pressedSpace, address, spaceId]);

  // Nothing is written until the extension binds the draft to this account.
  const bindFor = phase?.kind === 'binding' ? phase : null;
  const startBinding = React.useEffectEvent((signer: string, boundSpace: string) => {
    const handoff = handoffRef.current;
    if (!handoff) return;
    void bindAccount(handoff.channel, handoff.nonce, boundSpace).then(binding => {
      if (binding === 'bound') dispatch({ type: 'bound', signer, spaceId: boundSpace });
      else dispatch({ type: 'bind-failed', message: binding === 'wrong-account' ? WRONG_ACCOUNT : NOT_BOUND });
    });
  });
  const bindSigner = bindFor?.signer ?? null;
  const bindSpace = bindFor?.spaceId ?? null;
  React.useEffect(() => {
    if (bindSigner && bindSpace) startBinding(bindSigner, bindSpace);
  }, [bindSigner, bindSpace]);

  const publishing = phase?.kind === 'publishing' ? phase : null;
  const draft = state.kind === 'review' ? state.draft : null;
  // Reads the current draft without making it a reason to publish again.
  const startPublish = React.useEffectEvent((signer: string, boundSpace: string) => {
    if (!draft) return;
    const handoff = handoffRef.current;
    const onAttempt = () => {
      attempted.current = true;
      if (handoff) markAttempted(window, handoff.nonce);
    };
    publish(draft, { signer, spaceId: boundSpace, onAttempt }).then(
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
        // Found before anything was written: the reader presses again for the account now signed in.
        if (error instanceof FlagSignerChangedError) {
          dispatch({ type: 'signer-changed' });
          return;
        }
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
  const publishSigner = publishing?.signer ?? null;
  const publishSpace = publishing?.spaceId ?? null;
  // Once per publishing phase.
  React.useEffect(() => {
    if (publishSigner && publishSpace) startPublish(publishSigner, publishSpace);
  }, [publishSigner, publishSpace]);

  const cancel = () => {
    const wasAttempted = attempted.current;
    dispatch({ type: 'cancelled', attempted: wasAttempted });
    const handoff = handoffRef.current;
    forgetHandoff(window);
    // After an attempt the extension checks whether the flag landed before calling it cancelled.
    if (handoff)
      void report(handoff.channel, {
        type: 'cancelled',
        v: PROTOCOL_VERSION,
        nonce: handoff.nonce,
        attempted: wasAttempted,
      });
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
          {state.attempted
            ? 'Closed. Geo Lens will check whether it was published.'
            : 'Cancelled. Nothing was published. You can close this window.'}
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
                onClick={() => address && dispatch({ type: 'publish-pressed', signer: address, spaceId })}
                disabled={
                  !address ||
                  state.phase.kind === 'publishing' ||
                  state.phase.kind === 'binding' ||
                  state.phase.kind === 'waiting-for-space'
                }
              >
                {state.phase.kind === 'publishing' || state.phase.kind === 'binding'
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
