// POST /api/chat/inject — submits a URL to the external inject pipeline.
// We proxy here so the bearer token stays server-side.
import { readWalletSessionLowercase } from '~/core/auth/server/wallet-session';
import type { InjectType } from '~/core/chat/inject-types';
import { INJECT_SPACE, injectConfig, injectFetch } from '~/core/chat/server/inject-client';

import { ipCeilingLimit, loggedInLimit } from '../rate-limit';

const VALID_TYPES: ReadonlySet<InjectType> = new Set(['news-story-single', 'post', 'tweet']);
// Inject types that explicitly turn OFF claim extraction. Posts (Reddit + web)
// and tweets publish a Text block of the full body + Description summary as
// their primary content; Notable claims are noise on top of that. The pipeline
// still runs Pass 3a/3b (topics + entities + Description) regardless — Notable
// claims is the only thing the flag gates today. news-story-single isn't in
// this set because news-worker runs full enrich on it unconditionally.
const CLAIMS_OFF_TYPES: ReadonlySet<InjectType> = new Set(['post', 'tweet']);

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

export async function POST(req: Request) {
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
    console.error('[chat/inject] rate limiter unavailable; failing closed', err);
    return jsonError(503, 'Service temporarily unavailable.');
  }

  let url: string;
  let type: InjectType;
  try {
    const body = await req.json();
    if (typeof body?.url !== 'string') return jsonError(400, 'Invalid url');
    if (typeof body?.type !== 'string' || !VALID_TYPES.has(body.type as InjectType)) {
      return jsonError(400, 'Invalid type');
    }
    url = body.url.trim();
    type = body.type as InjectType;
    if (!url) return jsonError(400, 'Empty url');
  } catch {
    return jsonError(400, 'Invalid request body');
  }

  if (!injectConfig()) {
    console.error('[chat/inject] INJECT_BASE / INJECT_API_KEY not configured');
    return jsonError(503, 'Inject service not configured.');
  }

  const payload = {
    space: INJECT_SPACE,
    url,
    type,
    ...(CLAIMS_OFF_TYPES.has(type) ? { extract_claims: false } : {}),
  };

  let res: Response;
  try {
    res = await injectFetch('/inject', { method: 'POST', body: JSON.stringify(payload) });
  } catch (err) {
    console.error('[chat/inject] proxy fetch failed', err);
    if (err instanceof Error && err.name === 'AbortError') {
      return jsonError(504, 'Inject service timed out.');
    }
    return jsonError(502, 'Inject service unreachable.');
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    console.error('[chat/inject] inject submit non-OK', res.status, text);
    return jsonError(502, `Inject service returned ${res.status}.`);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return jsonError(502, 'Inject service returned non-JSON.');
  }

  const jobId = (data as { jobId?: unknown }).jobId;
  if (jobId === undefined || jobId === null) {
    console.error('[chat/inject] inject submit response missing jobId', data);
    return jsonError(502, 'Inject service response missing jobId.');
  }

  return new Response(JSON.stringify({ jobId: String(jobId) }), {
    status: 202,
    headers: { 'Content-Type': 'application/json' },
  });
}
