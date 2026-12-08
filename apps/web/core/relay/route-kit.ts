import { isSameOrigin } from '~/app/api/same-origin';

import { RelayNotConfigured } from './config';
import { RelayError } from './relay-client';
import { RelayAuthError, type RelayAuthCode } from './relay-sessions';
import { relayRuntime, type RelayRuntime } from './runtime';

const NO_STORE = { 'cache-control': 'private, no-store', vary: 'Cookie' } as const;

export function reply(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function refusal(code: string, status: number): Response {
  return reply({ error: code }, status);
}

const AUTH_STATUS: Record<RelayAuthCode, number> = {
  geo_sign_in_required: 401,
  sign_in_required: 401,
  account_changed: 409,
  wallet_mismatch: 403,
  invalid: 400,
};

/**
 * One Relay route: refuses a cross-site POST, answers 404 while Relay is off and 503 on a partial
 * configuration, reads a JSON object body of at most `maxBody` bytes with only the named keys,
 * and answers private, uncached JSON. Relay's own refusals keep their code; nothing is logged
 * of tokens, messages or signatures.
 */
export function relayRoute<K extends string>(options: {
  method: 'GET' | 'POST';
  keys?: readonly K[];
  maxBody?: number;
  /** The answer while Relay is off; 404 by default. */
  whenOff?: () => Response;
  handler: (input: { request: Request; runtime: RelayRuntime; body: Partial<Record<K, unknown>> }) => Promise<Response>;
}) {
  return async (request: Request): Promise<Response> => {
    if (options.method === 'POST' && !isSameOrigin(request)) return refusal('forbidden_origin', 403);
    let runtime: RelayRuntime | null;
    try {
      runtime = relayRuntime();
    } catch (error) {
      if (error instanceof RelayNotConfigured) return refusal('not_configured', 503);
      throw error;
    }
    if (!runtime) return options.whenOff?.() ?? refusal('not_enabled', 404);
    let body: Partial<Record<K, unknown>> = {};
    if (options.method === 'POST') {
      const parsed = await readBody(request, options.keys ?? [], options.maxBody ?? 4096);
      if (!parsed) return refusal('invalid_request', 400);
      body = parsed as Partial<Record<K, unknown>>;
    }
    try {
      return await options.handler({ request, runtime, body });
    } catch (error) {
      return errorReply(error);
    }
  };
}

export function errorReply(error: unknown): Response {
  if (error instanceof RelayAuthError) return refusal(error.code, AUTH_STATUS[error.code]);
  if (error instanceof RelayError) {
    if (error.status === 401) return refusal('sign_in_required', 401);
    if (error.status >= 500) return refusal('relay_unavailable', 503);
    return refusal(error.code, error.status === 429 ? 429 : 502);
  }
  console.error('[relay] route failed', error instanceof Error ? error.name : 'unknown');
  return refusal('internal_error', 500);
}

async function readBody(request: Request, keys: readonly string[], maxBody: number): Promise<Record<string, unknown> | null> {
  const text = await request.text().catch(() => null);
  if (text === null || text.length > maxBody) return null;
  if (!text) return {};
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).some(key => !keys.includes(key))) return null;
  return value as Record<string, unknown>;
}
