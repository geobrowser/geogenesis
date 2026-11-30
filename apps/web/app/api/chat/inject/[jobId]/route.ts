// GET /api/chat/inject/[jobId] — proxies one poll to the external inject
// pipeline, decoded by `fetchInjectJob` into JSON-safe ops. The API key never
// leaves the server.
import { readWalletSessionLowercase } from '~/core/auth/server/wallet-session';
import type { InjectPollResponse } from '~/core/chat/inject-types';
import { InjectResponseError, fetchInjectJob, injectConfig } from '~/core/chat/server/inject-client';

import { ipCeilingLimit, loggedInLimit } from '../../rate-limit';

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

  if (!injectConfig()) {
    console.error('[chat/inject/poll] INJECT_BASE / INJECT_API_KEY not configured');
    return jsonError(503, 'Inject service not configured.');
  }

  try {
    const job = await fetchInjectJob(jobId);
    return job.status === 'not_found' ? jsonError(404, 'Job not found') : jsonOk(job);
  } catch (err) {
    console.error('[chat/inject/poll] poll failed', err);
    if (err instanceof InjectResponseError) return jsonError(502, err.message);
    if (err instanceof Error && err.name === 'AbortError') return jsonError(504, 'Inject service timed out.');
    return jsonError(502, 'Inject service unreachable.');
  }
}
