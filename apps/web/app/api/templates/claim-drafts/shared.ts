import { type DraftStore, claimDraftStore } from '~/core/templates/find-claims/server/store';

export function json(status: number, body: unknown, headers?: Record<string, string>) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

/** Runs a handler with the store. A store or limiter that can't answer refuses the request. */
export async function withStore(run: (store: DraftStore) => Promise<Response>): Promise<Response> {
  try {
    return await run(claimDraftStore());
  } catch (error) {
    console.error('[claim-drafts] unavailable', error);
    return json(503, { error: "Finding claims isn't available right now." });
  }
}
