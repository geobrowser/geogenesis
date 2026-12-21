import { type ActionContext, type ActionKind } from './action-context';
import { type AnalyticsEventName, analyticsContextRevision, capture } from './analytics';
import { authAttemptForAction, completeAuthAction } from './auth-attempt';
import { ReceiptConfirmationTimeoutError } from './errors';

/** Only classify outcomes that prove the action did not execute. Network and
 * receipt timeouts remain unknown: retrying those could duplicate a landed write.
 * Emit an allowlisted category, never the provider message or request payload.
 */
export function classifyOperationFailure(error: unknown): 'rejected' | 'unavailable' | 'unknown' {
  let classification: 'rejected' | 'unavailable' | 'unknown' = 'unknown';
  for (let current = error, depth = 0; current != null && depth < 10; depth++) {
    if (typeof current !== 'object') break;
    // A receipt query may itself be rejected. That does not undo the submission,
    // even if a surrounding wrapper copied the cause's message or code.
    if (current instanceof ReceiptConfirmationTimeoutError) return 'unknown';
    const failure = current as { code?: unknown; cause?: unknown };
    if (failure.code === 4001) classification = 'rejected';
    if (current instanceof Error) {
      if (current.name === 'QueuedSendTimeoutError') classification = 'unavailable';
      // geo-chat refused the session exchange, so the request never reached the resource.
      if (current.name === 'GeoChatSessionError') classification = 'unavailable';
      if (/user rejected/i.test(current.message)) classification = 'rejected';
    }
    current = failure.cause;
  }
  return classification;
}

/** Queue wait and depth from a QueuedSendTimeoutError anywhere in the cause chain. */
export function queueTimeoutMetrics(error: unknown): { queue_wait_ms: number; queue_depth: number } | undefined {
  for (let current = error, depth = 0; current != null && depth < 10; depth++) {
    if (current instanceof Error && current.name === 'QueuedSendTimeoutError') {
      const { waitedMs, queueDepth } = current as Error & { waitedMs?: unknown; queueDepth?: unknown };
      if (typeof waitedMs === 'number' && typeof queueDepth === 'number') {
        return { queue_wait_ms: waitedMs, queue_depth: queueDepth };
      }
      return undefined;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export type OperationContext = { opportunity_id: string; presentation_instance_id: string };

/**
 * Why an operation did not do what it was asked. `conflict` is a refusal that arrives as an ordinary
 * answer rather than an error: geo-chat declining to book a debate that clashes with another.
 */
export type OperationFailureCode =
  'rejected' | 'unavailable' | 'invalid_input' | 'publish_failed' | 'conflict' | 'unknown';

// Canonical outcomes accept only the IDs, fixed categories and measurements used
// by our producers. Legacy outcome bags may also contain human-readable labels.
const CANONICAL_OUTCOME_FIELDS = new Set([
  'vote_direction',
  'vote_kind',
  'mutation_kind',
  'vote_action',
  'previous_vote_direction',
  'response_kind',
  'response_action',
  'entity_id',
  'space_id',
  'object_type',
  'user_operation_hash',
  'vote_id',
  'local_vote_count',
  'drop_reason',
  'winner_id',
  'previous_winner_id',
  'ranking_id',
  'rank_id',
  'item_count',
  'content_id',
  'target_entity_ids',
  'value_count',
  'relation_count',
  'comment_id',
  'created_space_id',
  'result_count',
  'method',
  'edit_scope',
  'edit_action',
  'queue_wait_ms',
  'queue_depth',
  'failure_code',
  // GEO-3495. The geo-chat id a debate request, rematch request or challenge was created with, so a
  // request joins to the debate it produced (geo-chat stores it on the debate).
  'request_id',
  // GEO-4008. How long a scheduled debate was asked for, in minutes: 30, or 60 for an hour.
  'duration_minutes',
  // GEO-3729. A Best debates grade: A, B, C or none (taken out), and the one before.
  'grade',
  'previous_grade',
]);

/**
 * Taken when an asynchronous action starts. The returned check is false once the analytics identity
 * has changed (logout, account switch), after which that action's result belongs to nobody present:
 * source reconciliation owns it, and it must not be captured under the current account.
 */
export function snapshotAnalyticsRevision(): () => boolean {
  const readRevision = () => {
    try {
      return analyticsContextRevision();
    } catch {
      return null;
    }
  };
  const contextRevision = readRevision();
  return () => readRevision() === contextRevision;
}

/**
 * GEO-3311. The lobby fields of the attribution, which the detail events (`vote_cast`) carry as well,
 * so a vote in a lobby or in answer to its room vote counts without a join through `operation_id`.
 */
function lobbyAttribution(attribution: ActionContext | undefined) {
  if (!attribution?.lobby_id) return {};
  return {
    lobby_id: attribution.lobby_id,
    ...(attribution.room_vote_id ? { room_vote_id: attribution.room_vote_id } : {}),
  };
}

/** One logical client attempt; transport retries reuse the SDK's immutable event ID. */
export function observeOperation(
  action: ActionKind,
  targetType: string,
  targetId: string,
  opportunity?: OperationContext,
  attribution?: ActionContext
) {
  const operationId = crypto.randomUUID();
  const authAttempt = authAttemptForAction(action, targetId, attribution?.auth_attempt_id);
  const isCurrent = snapshotAnalyticsRevision();
  const context = {
    measurement_version: 'growth-v2',
    operation_id: operationId,
    action_kind: action,
    target_type: targetType,
    target_id: targetId,
    ...opportunity,
  };
  const emitted = new Set<string>();
  let completed = false;
  const emit = (event: AnalyticsEventName, phase: string, properties: Record<string, unknown>) => {
    if (emitted.has(`${event}:${phase}`)) return;
    // Source reconciliation owns completion after logout/account switch. Never
    // assign an earlier actor's asynchronous result to the current account.
    if (!isCurrent()) return;
    emitted.add(`${event}:${phase}`);
    try {
      capture(event, {
        ...properties,
        ...context,
        // Only canonical completions carry page/surface attribution. Legacy events
        // keep their original target type and opportunity/display IDs for existing consumers.
        ...(event === 'action_completed'
          ? {
              ...attribution,
              auth_attempt_id: attribution?.auth_attempt_id ?? authAttempt?.id,
              action_context_version: 'v1',
            }
          : lobbyAttribution(attribution)),
      });
    } catch {
      /* Never fail a product action. */
    }
  };
  const complete = (outcome: 'succeeded' | 'failed' | 'unknown', properties: Record<string, unknown> = {}) => {
    if (completed) return;
    completed = true;
    const canonical = Object.fromEntries(
      Object.entries(properties).filter(([key]) => CANONICAL_OUTCOME_FIELDS.has(key))
    );
    if (attribution) emit('action_completed', 'complete', { ...canonical, outcome });
    if (authAttempt && isCurrent()) completeAuthAction(authAttempt, outcome, operationId);
  };
  if (opportunity) emit('action_attempted', 'attempt', {});
  return {
    operationId,
    isCurrent,
    succeeded(properties: Record<string, unknown> = {}) {
      complete('succeeded', properties);
    },
    /** `metrics` is numbers only, so no provider text or payload can reach analytics. */
    failed(code: OperationFailureCode, metrics?: Record<string, number>) {
      if (completed) return;
      complete(code === 'unknown' ? 'unknown' : 'failed', { ...metrics, failure_code: code });
      // GEO-3679: push-down and its undo are votes too, so their failures are reported like one.
      if (['vote', 'ranking', 'publish', 'push_down', 'undo_push_down'].includes(action))
        emit(code === 'unknown' ? 'action_outcome_unknown' : 'action_failed', code, {
          ...metrics,
          failure_code: code,
        });
    },
    outcome(
      event: 'vote_cast' | 'ranking_submitted',
      phase: 'submitted' | 'indexed',
      properties: Record<string, unknown>
    ) {
      if (phase === 'submitted') complete('succeeded', properties);
      emit(event, phase, { ...properties, outcome_phase: phase });
    },
  };
}

/** The outcome ids of a successful result, or none: reading them must never fail the action. */
function readOutcome<T>(outcomeOf: ((result: T) => Record<string, unknown>) | undefined, result: T) {
  try {
    return outcomeOf?.(result);
  } catch {
    return undefined;
  }
}

/**
 * Observe an async application operation without changing its result or errors. `failureOf` names a
 * failure the result carries without throwing; the caller still receives that result. `outcomeOf`
 * adds ids from a successful result to the completion (canonical outcome fields only).
 */
export async function runObservedAction<T>(
  action: ActionKind,
  context: ActionContext,
  run: () => Promise<T>,
  failureOf?: (result: T) => OperationFailureCode | null,
  outcomeOf?: (result: T) => Record<string, unknown>
): Promise<T> {
  const operation = observeOperation(action, context.target_type, context.target_id, undefined, context);
  try {
    const result = await run();
    const failure = failureOf?.(result) ?? null;
    if (failure) operation.failed(failure);
    else operation.succeeded(readOutcome(outcomeOf, result));
    return result;
  } catch (error) {
    operation.failed(classifyOperationFailure(error));
    throw error;
  }
}

/** Synchronous actions (navigation, local editing, message dispatch). */
export function recordAction(action: ActionKind, context: ActionContext, properties: Record<string, unknown> = {}) {
  observeOperation(action, context.target_type, context.target_id, undefined, context).succeeded(properties);
}
