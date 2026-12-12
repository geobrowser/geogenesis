/** One bounded JSON call to Relay: no redirects, a deadline, a size cap, and at most one
 * retry on a stale keep-alive socket reset for safe/idempotent calls. */
export class RelayRefusal extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string;
  constructor(status: number, code: string, field: string, cause?: unknown) {
    super(`Relay refused: ${code}${field ? ` (${field})` : ""}`, cause === undefined ? undefined : { cause });
    this.status = status; this.code = code; this.field = field;
  }
}

export type Json = Record<string, unknown>;
export type Call = {
  readonly method?: "GET" | "POST";
  readonly bearer?: string;
  readonly body?: unknown;
  readonly timeoutMs?: number;
  readonly limit?: number;
  /** Retry once on a keep-alive socket reset before a response; defaults to true for GET. */
  readonly retryOnReset?: boolean;
};

const RESET_CODES = new Set(["ECONNRESET", "EPIPE", "ECONNABORTED", "UND_ERR_SOCKET", "UND_ERR_CLOSED"]);

export function isTransientSocketReset(error: unknown, depth = 0): boolean {
  if (!error || typeof error !== "object" || depth >= 4) return false;
  const record = error as { code?: unknown; cause?: unknown };
  if (typeof record.code === "string" && RESET_CODES.has(record.code)) return true;
  return isTransientSocketReset(record.cause, depth + 1);
}

export async function relayJson(fetcher: typeof fetch, url: string, call: Call = {}): Promise<Json> {
  const method = call.method ?? (call.body === undefined ? "GET" : "POST");
  const retryable = call.retryOnReset ?? method === "GET";
  let response: Response | undefined;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      response = await fetcher(url, {
        method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(call.timeoutMs ?? 15_000),
        headers: { accept: "application/json", ...(call.body === undefined ? {} : { "content-type": "application/json" }), ...(call.bearer ? { authorization: `Bearer ${call.bearer}` } : {}) },
        body: call.body === undefined ? undefined : JSON.stringify(call.body),
      });
      break;
    } catch (error) {
      if (attempt === 0 && retryable && isTransientSocketReset(error)) {
        await new Promise(resolve => setTimeout(resolve, 25));
        continue;
      }
      throw new RelayRefusal(503, "relay_unavailable", "", error);
    }
  }
  const text = await boundedText(response!, call.limit ?? 65_536);
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new RelayRefusal(502, "invalid_relay_response", ""); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new RelayRefusal(502, "invalid_relay_response", "");
  const object = value as Json;
  if (!response!.ok) {
    const code = typeof object.error === "string" && /^[a-z_]{1,80}$/.test(object.error) ? object.error : "relay_refused";
    const field = typeof object.field === "string" && object.field.length <= 80 ? object.field : "";
    throw new RelayRefusal(response!.status, code, field);
  }
  return object;
}

async function boundedText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel().catch(() => {}); throw new RelayRefusal(502, "invalid_relay_response", "size"); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString("utf8");
}
