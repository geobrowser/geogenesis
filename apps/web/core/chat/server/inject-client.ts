// Server-only: submits and polls jobs of the external inject service, and decodes a finished job's
// GRC-20 edit into JSON-safe ops. The API key stays here.
import { type Edit, decodeEdit } from '@geoprotocol/grc-20';

import type {
  InjectPollResponse,
  InjectType,
  SerializedOp,
  SerializedPropertyValue,
  SerializedUnsetLanguage,
  SerializedUnsetValue,
  SerializedValue,
} from '~/core/chat/inject-types';

// Lowercase 32-char hex string with no dashes. Matches geogenesis' canonical
// id format throughout the local store and the geo-sdk lite `Op` type.
function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function serializeUnsetLanguage(lang: { type: string; language?: Uint8Array }): SerializedUnsetLanguage {
  if (lang.type === 'specific' && lang.language) {
    return { type: 'specific', language: bytesToHex(lang.language) };
  }
  if (lang.type === 'english') return { type: 'english' };
  return { type: 'all' };
}

// Walks the discriminated Value union from grc-20 and returns the JSON-safe shape.
// Decimal mantissa.bigint becomes a string; bytes/embedding payloads become hex.
function serializeValue(v: unknown): SerializedValue {
  const value = v as { type: string; [k: string]: unknown };
  switch (value.type) {
    case 'boolean':
      return { type: 'boolean', value: value.value as boolean };
    case 'integer':
      return {
        type: 'integer',
        value: (value.value as bigint).toString(),
        ...(value.unit ? { unit: bytesToHex(value.unit as Uint8Array) } : {}),
      };
    case 'float':
      return {
        type: 'float',
        value: value.value as number,
        ...(value.unit ? { unit: bytesToHex(value.unit as Uint8Array) } : {}),
      };
    case 'decimal': {
      const m = value.mantissa as { type: 'i64'; value: bigint } | { type: 'big'; bytes: Uint8Array };
      const mantissa =
        m.type === 'i64'
          ? { type: 'i64' as const, value: m.value.toString() }
          : { type: 'big' as const, bytes: bytesToHex(m.bytes) };
      return {
        type: 'decimal',
        exponent: value.exponent as number,
        mantissa,
        ...(value.unit ? { unit: bytesToHex(value.unit as Uint8Array) } : {}),
      };
    }
    case 'text':
      return {
        type: 'text',
        value: value.value as string,
        ...(value.language ? { language: bytesToHex(value.language as Uint8Array) } : {}),
      };
    case 'bytes':
      return { type: 'bytes', value: bytesToHex(value.value as Uint8Array) };
    case 'date':
      return { type: 'date', value: value.value as string };
    case 'time':
      return { type: 'time', value: value.value as string };
    case 'datetime':
      return { type: 'datetime', value: value.value as string };
    case 'schedule':
      return { type: 'schedule', value: value.value as string };
    case 'point':
      return {
        type: 'point',
        lat: value.lat as number,
        lon: value.lon as number,
        ...(value.alt !== undefined ? { alt: value.alt as number } : {}),
      };
    case 'rect':
      return {
        type: 'rect',
        minLat: value.minLat as number,
        minLon: value.minLon as number,
        maxLat: value.maxLat as number,
        maxLon: value.maxLon as number,
      };
    case 'embedding':
      return {
        type: 'embedding',
        subType: value.subType as number,
        dims: value.dims as number,
        data: bytesToHex(value.data as Uint8Array),
      };
    default:
      throw new Error(`Unknown value type: ${String(value.type)}`);
  }
}

function serializePropertyValue(pv: { property: Uint8Array; value: unknown }): SerializedPropertyValue {
  return { property: bytesToHex(pv.property), value: serializeValue(pv.value) };
}

function serializeUnsetValue(u: {
  property: Uint8Array;
  language: { type: string; language?: Uint8Array };
}): SerializedUnsetValue {
  return { property: bytesToHex(u.property), language: serializeUnsetLanguage(u.language) };
}

function serializeOps(ops: Edit['ops']): SerializedOp[] {
  return ops.map((op): SerializedOp => {
    switch (op.type) {
      case 'createEntity':
        return { type: 'createEntity', id: bytesToHex(op.id), values: op.values.map(serializePropertyValue) };
      case 'updateEntity':
        return {
          type: 'updateEntity',
          id: bytesToHex(op.id),
          set: op.set.map(serializePropertyValue),
          unset: op.unset.map(serializeUnsetValue),
        };
      case 'deleteEntity':
        return { type: 'deleteEntity', id: bytesToHex(op.id) };
      case 'restoreEntity':
        return { type: 'restoreEntity', id: bytesToHex(op.id) };
      case 'createRelation':
        return {
          type: 'createRelation',
          id: bytesToHex(op.id),
          relationType: bytesToHex(op.relationType),
          from: bytesToHex(op.from),
          to: bytesToHex(op.to),
          ...(op.fromIsValueRef !== undefined ? { fromIsValueRef: op.fromIsValueRef } : {}),
          ...(op.toIsValueRef !== undefined ? { toIsValueRef: op.toIsValueRef } : {}),
          ...(op.fromSpace ? { fromSpace: bytesToHex(op.fromSpace) } : {}),
          ...(op.fromVersion ? { fromVersion: bytesToHex(op.fromVersion) } : {}),
          ...(op.toSpace ? { toSpace: bytesToHex(op.toSpace) } : {}),
          ...(op.toVersion ? { toVersion: bytesToHex(op.toVersion) } : {}),
          ...(op.entity ? { entity: bytesToHex(op.entity) } : {}),
          ...(op.position ? { position: op.position } : {}),
        };
      case 'updateRelation':
        return {
          type: 'updateRelation',
          id: bytesToHex(op.id),
          ...(op.fromSpace ? { fromSpace: bytesToHex(op.fromSpace) } : {}),
          ...(op.fromVersion ? { fromVersion: bytesToHex(op.fromVersion) } : {}),
          ...(op.toSpace ? { toSpace: bytesToHex(op.toSpace) } : {}),
          ...(op.toVersion ? { toVersion: bytesToHex(op.toVersion) } : {}),
          ...(op.position ? { position: op.position } : {}),
          unset: op.unset,
        };
      case 'deleteRelation':
        return { type: 'deleteRelation', id: bytesToHex(op.id) };
      case 'restoreRelation':
        return { type: 'restoreRelation', id: bytesToHex(op.id) };
      case 'createValueRef':
        return {
          type: 'createValueRef',
          id: bytesToHex(op.id),
          entity: bytesToHex(op.entity),
          property: bytesToHex(op.property),
          ...(op.language ? { language: bytesToHex(op.language) } : {}),
          ...(op.space ? { space: bytesToHex(op.space) } : {}),
        };
    }
  });
}

type InjectEditEnvelope = {
  encoding?: string;
  editId?: string;
  name?: string;
  opCount?: number;
  data?: string;
};

type InjectPollBody = {
  status?: string;
  story?: { edit?: InjectEditEnvelope | null } | null;
  posts?: Array<{ edit?: InjectEditEnvelope | null } | null> | null;
  errors?: unknown;
};

function extractEditEnvelope(body: InjectPollBody): InjectEditEnvelope | null {
  if (body.story?.edit) return body.story.edit;
  const firstPost = body.posts?.[0];
  if (firstPost && firstPost.edit) return firstPost.edit;
  return null;
}

const INJECT_FETCH_TIMEOUT_MS = 15_000;
export const INJECT_SPACE = 'world-affairs' as const;

export function injectConfig(): { base: string; apiKey: string } | null {
  const base = process.env.INJECT_BASE?.trim().replace(/\/$/, '');
  const apiKey = process.env.INJECT_API_KEY?.trim();
  return base && apiKey ? { base, apiKey } : null;
}

/** A submit that certainly started no job. Other failures (a timeout, a dropped reply) may have. */
export class InjectNotStartedError extends Error {}

/** Whether an answer turns the request away. A 5xx, 408 or 429 can follow a job being queued. */
const isRefusal = (status: number) => status >= 400 && status < 500 && status !== 408 && status !== 429;
const UNREACHED_CODES = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT'];

const neverReached = (error: unknown) => {
  const cause = (error as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === 'string' && UNREACHED_CODES.includes(cause.code);
};

/** The service answered, but not with something usable. The message is safe to show. */
export class InjectResponseError extends Error {
  constructor(
    message: string,
    readonly detail = ''
  ) {
    super(message);
  }
}

/** Authenticated request to the service. Rejects with an `AbortError` when it doesn't answer in time. */
export async function injectFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const config = injectConfig();
  if (!config) throw new Error('INJECT_BASE / INJECT_API_KEY not configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), INJECT_FETCH_TIMEOUT_MS);
  try {
    return await fetch(`${config.base}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Submits a URL; resolves to the job id. Throws on any failure. */
export async function startInjectJob(url: string, type: InjectType): Promise<string> {
  if (!injectConfig()) throw new InjectNotStartedError('INJECT_BASE / INJECT_API_KEY not configured');
  const res = await injectFetch('/inject', {
    method: 'POST',
    // Unlike the chat import, posts and tweets keep claim extraction on: the claims are what is wanted.
    body: JSON.stringify({ space: INJECT_SPACE, url, type }),
  }).catch((error: unknown) => {
    throw neverReached(error) ? new InjectNotStartedError('inject service unreachable') : error;
  });
  if (!res.ok) {
    const message = `inject submit returned ${res.status}`;
    throw isRefusal(res.status) ? new InjectNotStartedError(message) : new Error(message);
  }
  const data = (await res.json()) as { jobId?: unknown };
  if (data.jobId === undefined || data.jobId === null) throw new Error('inject submit response missing jobId');
  return String(data.jobId);
}

/** One poll of a job, decoded. `not_found`: the service has no record of the job. Throws when it can't be read. */
export async function fetchInjectJob(jobId: string): Promise<InjectPollResponse | { status: 'not_found' }> {
  let res = await injectFetch(`/inject/${encodeURIComponent(jobId)}`);
  // A job the public path has dropped may still be on the admin one.
  if (res.status === 404) res = await injectFetch(`/admin/inject/${encodeURIComponent(jobId)}`);
  if (res.status === 404) return { status: 'not_found' };
  if (!res.ok) {
    throw new InjectResponseError(`Inject service returned ${res.status}.`, await res.text().catch(() => ''));
  }
  const body: unknown = await res.json().catch(() => null);
  if (typeof body !== 'object' || body === null) throw new InjectResponseError('Inject service returned non-JSON.');
  return decodeInjectPollBody(body as InjectPollBody);
}

/** A finished job whose edit can't be read is a failed job: polling it again would read the same edit. */
function decodeInjectPollBody(body: InjectPollBody): InjectPollResponse {
  const errors = Array.isArray(body.errors) ? body.errors : [];
  const status = typeof body.status === 'string' ? body.status : 'pending';
  if (status === 'failed') return { status: 'failed', error: errors.length > 0 ? String(errors[0]) : undefined };
  if (status !== 'completed') return { status: 'pending' };

  const envelope = extractEditEnvelope(body);
  // Completed with no edit: preparing the ops hasn't finished, or failed silently.
  if (!envelope?.data) return { status: 'failed', error: 'No edit data in completed job.' };
  if (envelope.encoding && envelope.encoding !== 'grc20-edit-v2-base64') {
    console.error('[inject] unexpected encoding', envelope.encoding);
    return { status: 'failed', error: `Unsupported edit encoding: ${envelope.encoding}` };
  }
  let decoded: Edit;
  try {
    decoded = decodeEdit(Uint8Array.from(Buffer.from(envelope.data, 'base64')));
  } catch (error) {
    console.error('[inject] decodeEdit failed', error);
    return { status: 'failed', error: 'Failed to decode edit.' };
  }
  let ops: SerializedOp[];
  try {
    ops = serializeOps(decoded.ops);
  } catch (error) {
    console.error('[inject] serializeOps failed', error);
    return { status: 'failed', error: 'Failed to serialize ops.' };
  }
  if (errors.length > 0) console.warn('[inject] completed with errors', errors);
  return { status: 'completed', name: decoded.name ?? envelope.name ?? '', ops };
}
