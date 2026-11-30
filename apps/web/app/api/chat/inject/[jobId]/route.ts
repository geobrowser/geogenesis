// GET /api/chat/inject/[jobId] — proxies one poll to the external inject
// pipeline. When the job is complete, decodes the embedded GRC-20 v2 Edit
// server-side and returns the ops as JSON-safe objects (Uint8Array ids → hex,
// bigints → strings). The API key never leaves the server.
import { type Edit, decodeEdit } from '@geoprotocol/grc-20';

import { readWalletSessionLowercase } from '~/core/auth/server/wallet-session';
import type { InjectPollResponse, SerializedOp } from '~/core/chat/inject-types';
import { type InjectPollBody, extractEditEnvelope, serializeOps } from '~/core/chat/server/inject-client';

import { ipCeilingLimit, loggedInLimit } from '../../rate-limit';

const INJECT_FETCH_TIMEOUT_MS = 15_000;

function isSameOrigin(req: Request): boolean {
  // Prefer Sec-Fetch-Site when the browser provides it (Fetch Metadata).
  // Browsers omit `Origin` on same-origin GET/HEAD requests per the Fetch
  // spec, which previously caused poll GETs to be rejected here even though
  // they come from the same React app as the POST that just succeeded.
  // Sec-Fetch-Site is sent on every fetch regardless of method.
  const site = req.headers.get('sec-fetch-site');
  if (site !== null) {
    return site === 'same-origin' || site === 'none';
  }
  // Legacy fallback for non-browser clients / older browsers that don't
  // emit Sec-Fetch-Site. Same check as before.
  const origin = req.headers.get('origin');
  const host = req.headers.get('host');
  if (!origin) return process.env.NODE_ENV !== 'production';
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

function getClientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const real = req.headers.get('x-real-ip');
  if (real) return real;
  return `noip:${crypto.randomUUID()}`;
}

function jsonError(status: number, message: string, extraHeaders?: Record<string, string>) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function rateLimitResponse(reset: number) {
  const retryAfter = Math.max(1, Math.ceil((reset - Date.now()) / 1000));
  return jsonError(429, 'Rate limit exceeded.', { 'Retry-After': retryAfter.toString() });
}

function jsonOk(body: InjectPollResponse) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

function injectBase(): string | null {
  const raw = process.env.INJECT_BASE?.trim();
  if (!raw) return null;
  return raw.replace(/\/$/, '');
}

async function getFromInject(path: string, apiKey: string) {
  const base = injectBase();
  if (!base) throw new Error('INJECT_BASE not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INJECT_FETCH_TIMEOUT_MS);
  try {
    return await fetch(`${base}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  if (!isSameOrigin(req)) {
    return jsonError(403, 'Forbidden');
  }

  const wallet = await readWalletSessionLowercase();
  if (!wallet) {
    return jsonError(401, 'Sign in to use inject.');
  }

  const ip = getClientIp(req);
  try {
    const [identity, ipCeiling] = await Promise.all([loggedInLimit.limit(wallet), ipCeilingLimit.limit(ip)]);
    if (!identity.success || !ipCeiling.success) {
      const reset = Math.max(identity.success ? 0 : identity.reset, ipCeiling.success ? 0 : ipCeiling.reset);
      return rateLimitResponse(reset);
    }
  } catch (err) {
    console.error('[chat/inject/poll] rate limiter unavailable; failing closed', err);
    return jsonError(503, 'Service temporarily unavailable.');
  }

  const { jobId } = await ctx.params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(jobId)) {
    return jsonError(400, 'Invalid jobId');
  }

  const apiKey = process.env.INJECT_API_KEY?.trim();
  if (!apiKey || !injectBase()) {
    console.error('[chat/inject/poll] INJECT_BASE / INJECT_API_KEY not configured');
    return jsonError(503, 'Inject service not configured.');
  }

  let res: Response;
  try {
    res = await getFromInject(`/inject/${encodeURIComponent(jobId)}`, apiKey);
    if (res.status === 404) {
      console.log('[chat/inject/poll] /inject/:jobId 404, falling back to /admin/inject/:jobId');
      res = await getFromInject(`/admin/inject/${encodeURIComponent(jobId)}`, apiKey);
    }
  } catch (err) {
    console.error('[chat/inject/poll] proxy fetch failed', err);
    if (err instanceof Error && err.name === 'AbortError') {
      return jsonError(504, 'Inject service timed out.');
    }
    return jsonError(502, 'Inject service unreachable.');
  }

  if (res.status === 404) {
    return jsonError(404, 'Job not found');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error('[chat/inject/poll] non-OK', res.status, text);
    return jsonError(502, `Inject service returned ${res.status}.`);
  }

  let body: InjectPollBody;
  try {
    body = (await res.json()) as InjectPollBody;
  } catch {
    return jsonError(502, 'Inject service returned non-JSON.');
  }

  const status = typeof body.status === 'string' ? body.status : 'pending';

  if (status === 'failed') {
    const errs = Array.isArray(body.errors) && body.errors.length > 0 ? String(body.errors[0]) : undefined;
    return jsonOk({ status: 'failed', error: errs });
  }

  if (status !== 'completed') {
    return jsonOk({ status: 'pending' });
  }

  const envelope = extractEditEnvelope(body);
  if (!envelope || !envelope.data) {
    // Stage `completed` with no edit means prepare-ops hasn't finished or failed silently.
    return jsonOk({ status: 'failed', error: 'No edit data in completed job.' });
  }

  if (envelope.encoding && envelope.encoding !== 'grc20-edit-v2-base64') {
    console.error('[chat/inject/poll] unexpected encoding', envelope.encoding);
    return jsonOk({ status: 'failed', error: `Unsupported edit encoding: ${envelope.encoding}` });
  }

  let decoded: Edit;
  try {
    const bytes = Uint8Array.from(Buffer.from(envelope.data, 'base64'));
    decoded = decodeEdit(bytes);
  } catch (err) {
    console.error('[chat/inject/poll] decodeEdit failed', err);
    return jsonOk({ status: 'failed', error: 'Failed to decode edit.' });
  }

  let ops: SerializedOp[];
  try {
    ops = serializeOps(decoded.ops);
  } catch (err) {
    console.error('[chat/inject/poll] serializeOps failed', err);
    return jsonOk({ status: 'failed', error: 'Failed to serialize ops.' });
  }

  if (Array.isArray(body.errors) && body.errors.length > 0) {
    console.warn('[chat/inject/poll] completed with errors', body.errors);
  }

  return jsonOk({ status: 'completed', name: decoded.name ?? envelope.name ?? '', ops });
}
