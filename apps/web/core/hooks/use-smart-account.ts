'use client';

import type { GeoWalletClient } from '@geogenesis/auth/account';
import { RevertedUserOperationError } from '@geogenesis/auth/account';
import { useQuery } from '@tanstack/react-query';

import * as React from 'react';

import { useWalletSessionSync } from '~/core/auth/wallet-session-sync';
import { reportError } from '~/core/telemetry/logger';
import { toViemAccount, usePrivy, useWallets } from '~/core/wallet/auth-hooks';
import { embeddedWalletAddress, findEmbeddedWallet } from '~/core/wallet/embedded-wallet';

import { ReceiptConfirmationTimeoutError } from '../errors';
import { GEO_NETWORK } from '../sdk/geo-network';
import {
  MAX_QUEUE_WAIT_MS,
  enqueueFor,
  recoverAlreadyKnownSubmission,
  submitOrResumeUserOperation,
  withSubmissionRetry,
} from './smart-account-send-queue';
import { sendTransactionReportingSubmission } from './smart-account-submission';

export function smartAccountQueryKey(embeddedWalletAddress: string | null | undefined) {
  return ['smart-account', embeddedWalletAddress] as const;
}

export function signingAccountDelayMs() {
  const allowed = process.env.NODE_ENV === 'development' || process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview';
  const ms = Number(process.env.NEXT_PUBLIC_DELAY_SIGNING_ACCOUNT_MS);
  return allowed && ms > 0 ? ms : 0;
}

/** Bounds the wait for the server's wallet session, so a session that never syncs can't hold writes. */
export const WALLET_SESSION_WAIT_MS = 10_000;

/** When each address's wait started, shared so a later mount doesn't wait again. Resets with the page. */
const waitStartedAt = new Map<string, number>();

/** Whether writes may go: the server's session holds `address`, syncing gave up, or the wait ran out. */
function useWalletSessionReady(address: `0x${string}` | null) {
  const { settled } = useWalletSessionSync(address);
  const [expiredFor, setExpiredFor] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (address === null) {
      // Signed out: a later sign-in on this page waits afresh.
      waitStartedAt.clear();
      setExpiredFor(null);
      return;
    }
    if (settled) return;
    const startedAt = waitStartedAt.get(address) ?? Date.now();
    waitStartedAt.set(address, startedAt);
    const timer = setTimeout(() => setExpiredFor(address), startedAt + WALLET_SESSION_WAIT_MS - Date.now());
    return () => clearTimeout(timer);
  }, [address, settled]);
  return address !== null && (settled || expiredFor === address);
}

/** react-query hands every mounted hook the same error object; report each one once. */
const reportedInitErrors = new WeakSet<object>();

/** Test seam. */
export function resetWalletSessionWaitForTests() {
  waitStartedAt.clear();
}

/** The signing account, once it is built and the server's wallet session holds it (bounded). */
export function useSmartAccount() {
  const { ready, authenticated, user } = usePrivy();
  const { wallets } = useWallets();
  const sessionReady = useWalletSessionReady(authenticated ? embeddedWalletAddress(user) : null);

  // Privy embedded wallet — the EIP-7702 authority for the configured Geo chain. We need this
  // separately from the wagmi WalletClient because viem's signAuthorization rejects
  // JSON-RPC accounts; only a viem LocalAccount built via Privy's toViemAccount has a
  // usable signAuthorization method.
  const embeddedWallet = findEmbeddedWallet(wallets);

  const { data: builtAccount, error } = useQuery({
    queryKey: smartAccountQueryKey(embeddedWallet?.address),
    enabled: Boolean(embeddedWallet),
    queryFn: async () => {
      // ZeroDev EIP-7702 on every Geo chain — the chain identity comes from the
      // env-driven GEO_NETWORK config, so a network flip changes nothing here.
      // (The legacy v1 Safe+Pimlico mainnet stack was removed with the v2
      // registry: it keyed permissions on the Safe address, while the v2
      // registry keys on the Privy EOA.) Use the Privy embedded wallet as the
      // EOA signer — toViemAccount wraps it in a viem LocalAccount whose
      // signAuthorization routes through Privy's signing API (the wagmi
      // WalletClient is JSON-RPC and would be rejected by viem's
      // signAuthorization action).
      if (!embeddedWallet) return null;

      const delayMs = signingAccountDelayMs();
      if (delayMs) await new Promise(resolve => setTimeout(resolve, delayMs));

      const signer = await toViemAccount({ wallet: embeddedWallet });

      const { generateZeroDevAccount } = await import('@geogenesis/auth/account');
      // GEO_NETWORK carries the chain, RPC, and sponsorship endpoints for the
      // configured network.
      const zeroDevAccount = await generateZeroDevAccount({
        network: GEO_NETWORK,
        // Cast: @privy-io/react-auth pins viem ^2.47.4 while apps/web pins ^2.48.1,
        // so the LocalAccount type identities don't match across the workspace boundary
        // even though the runtime shape is identical. Adding `viem` to the root overrides
        // would fix it cleanly but risks dragging other transitive deps along; the cast
        // is fine since both sides use the same structural shape.
        signer: signer as Parameters<typeof generateZeroDevAccount>[0]['signer'],
      });

      // Three failure modes to defend against here (the shared per-EOA queue in
      // ./smart-account-send-queue is the mechanism):
      //
      // 1. AA25 nonce races: the kernel client computes the nonce at submit time,
      //    so two overlapping sends (a vote fired while a publish is pending, two
      //    sequential UserOps where the first is bundler-accepted but not yet
      //    included) compute the same nonce and the bundler simulator rejects the
      //    second. Fix: serialize every send — sendTransaction and
      //    sendUserOperation alike — through the per-EOA queue, and hold
      //    each sendUserOperation slot until its receipt confirms inclusion.
      //    (kernel sendTransaction already waits for its receipt internally.)
      //
      // 1b. AA25 even with serialization: the account's nonce is read fresh via a
      //    plain RPC `client` (Conduit) that is a separate backend from the
      //    bundler (ZeroDev) confirming inclusion. If that RPC lags the bundler's
      //    view by even one block, the very next send after a confirmed one can
      //    read a stale nonce and get rejected as InvalidAccountNonceError. This
      //    rejection happens at eth_sendUserOperation, before any hash exists, so
      //    by the ERC-4337 spec nothing was submitted — a retry (see
      //    withSubmissionRetry) is safe and re-reads the nonce fresh. The same is
      //    true of an EntryPoint simulateValidation refusal, which is why that is
      //    retried too; both went unretried and reached users as raw dialogs until
      //    GEO-2810.
      //
      // 2. Duplicate submissions on retry: callers wrap sends in Effect.retry
      //    (~10s windows). Once the bundler has accepted a UserOp, a failure
      //    thrown from this wrapper makes those retries RE-SUBMIT an op that may
      //    already be landing — duplicate edit/comment/proposal on-chain. So
      //    after submission we only ever retry the receipt *wait*, and if the
      //    receipt still hasn't arrived we keep waiting until well past every
      //    caller's retry window before surfacing the failure (with the hash, so
      //    it's diagnosable). Submission is at-most-once by construction. An
      //    included-but-REVERTED op is different: nothing landed on-chain, so
      //    surfacing it immediately is safe (a retry can't duplicate anything)
      //    and required (receipt.success=false must not read as success).
      //
      //    The "past every caller's retry window" half of that does NOT hold, and
      //    never did: Effect's Schedule.elapsed starts at the first FAILURE, so a
      //    receipt timeout at 90s opens a fresh 10s retry window and the caller
      //    re-runs the send. On 2026-09-30 that re-run prepared the same op against
      //    the still-pending nonce, the bundler answered "already known", and a
      //    FAST publish that landed ~70s later was reported as failed with its vote
      //    and execute never sent. Two guards now sit under every caller:
      //    submitOrResumeUserOperation resumes the receipt wait for a re-run of the
      //    same calls instead of submitting again, and recoverAlreadyKnownSubmission
      //    treats "already known" as the accepted submission it is and waits on its
      //    hash.
      const eoaAddress = zeroDevAccount.account.address;

      // How long a submitted op's receipt is waited for before the failure is
      // surfaced. Surfacing it does trigger a caller re-run (see the note on
      // Schedule.elapsed above); submitOrResumeUserOperation turns that re-run into
      // a second wait on the same hash. This is also the number MAX_QUEUE_WAIT_MS is
      // sized against — a sendUserOperation holds its
      // queue slot for this long in the worst case.
      const RECEIPT_DEADLINE_MS = 90_000;

      // viem's waitForUserOperationReceipt defaults to its own ~120s timeout, so
      // without an explicit per-attempt bound the deadline check below could not
      // run until well past RECEIPT_DEADLINE_MS — the slot hold would silently
      // exceed the budget the queue is sized against. Slice it instead: each
      // attempt is bounded, and the loop owns the total.
      const RECEIPT_ATTEMPT_TIMEOUT_MS = 30_000;

      const confirmInclusion = async (hash: `0x${string}`) => {
        const startedAt = Date.now();
        let lastError: unknown;
        // waitForUserOperationReceipt polls internally but rejects on transient
        // RPC errors mid-poll. Retry the wait — never the submission.
        for (;;) {
          try {
            const receipt = await zeroDevAccount.waitForUserOperationReceipt({
              hash,
              timeout: RECEIPT_ATTEMPT_TIMEOUT_MS,
            });
            if (!receipt.success) {
              throw new RevertedUserOperationError(hash);
            }
            return;
          } catch (error) {
            if (error instanceof RevertedUserOperationError) {
              // Terminal, not transient — don't burn the deadline re-polling a
              // receipt that already says the op reverted.
              throw error;
            }
            lastError = error;
            if (Date.now() - startedAt >= RECEIPT_DEADLINE_MS) {
              throw new ReceiptConfirmationTimeoutError(
                `UserOperation ${hash} was submitted but its receipt did not arrive within ${
                  RECEIPT_DEADLINE_MS / 1000
                }s. It may still land on-chain — do not resubmit blindly.`,
                { cause: lastError }
              );
            }
            await new Promise(resolve => setTimeout(resolve, 2_000));
          }
        }
      };

      // Typed against the GeoWalletClient contract (no cast) so a consumer
      // reaching for a method this wrapper doesn't provide fails to compile
      // instead of throwing `undefined is not a function` at runtime.
      const wrapped: GeoWalletClient = {
        account: zeroDevAccount.account,
        // Reads don't contend for nonces — delegate straight through, no queue.
        waitForUserOperationReceipt: args => zeroDevAccount.waitForUserOperationReceipt(args),
        // Queue-wait bounded: sendTransaction callers sit under
        // useSmartAccountTransaction's timeout, and the bound is what guarantees a
        // timed-out call never submits later (see QueuedSendTimeoutError).
        //
        // `onSubmitted` swaps the kernel's opaque submit-and-wait for the same two steps
        // run separately, so the caller hears when the bundler accepted the op (GEO-2889).
        // Same queue slot, held through inclusion either way.
        sendTransaction: (txArgs, options) =>
          enqueueFor(
            eoaAddress,
            () => {
              const onSubmitted = options?.onSubmitted;
              if (!onSubmitted) return withSubmissionRetry(() => zeroDevAccount.sendTransaction(txArgs));
              return sendTransactionReportingSubmission(zeroDevAccount, txArgs, onSubmitted);
            },
            { maxQueueWaitMs: MAX_QUEUE_WAIT_MS }
          ),
        // Deliberately NOT queue-wait bounded: publish/comment/deploy callers have no
        // outer timeout, only error-triggered retries, so a long queue wait should
        // block-and-succeed rather than fail.
        sendUserOperation: (args: {
          calls: ReadonlyArray<{ to: `0x${string}`; data: `0x${string}`; value?: bigint }>;
        }) =>
          // The retry wraps the SUBMISSION ONLY. confirmInclusion must stay outside it:
          // once a hash exists the op may be landing, and re-running the send from a
          // confirm-phase failure is the duplicate-publish hazard described in (2) above.
          enqueueFor(eoaAddress, () =>
            submitOrResumeUserOperation(
              eoaAddress,
              args.calls,
              () =>
                withSubmissionRetry(() => recoverAlreadyKnownSubmission(() => zeroDevAccount.sendUserOperation(args))),
              confirmInclusion
            )
          ),
      };

      return wrapped;
    },
  });
  const smartAccount = builtAccount && sessionReady ? builtAccount : null;

  // Without this, an init failure (Privy signing, ZeroDev RPC, 7702 kernel
  // setup) leaves consumers with smartAccount=null / isLoading=false —
  // indistinguishable from logged-out. A console line alone never reached us:
  // on 2026-12-01 a new user sat behind Reconnect for six minutes, through a
  // reload, and the only trace was `stall_cause: smart_account_error`. Once per
  // error, since this hook renders in many places.
  React.useEffect(() => {
    if (!error || reportedInitErrors.has(error)) return;
    reportedInitErrors.add(error);
    console.error('[SMART-ACCOUNT] initialization failed:', error);
    reportError(error, { tags: { area: 'smart_account_init' } });
  }, [error]);

  const isLoading = !ready || (authenticated && !smartAccount && !error);

  return { smartAccount, isLoading, error: error ?? null };
}
