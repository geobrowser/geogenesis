import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MAX_SEARCH_QUERY_LENGTH } from '~/core/io/search-query';

import {
  GeoChatRequestError,
  GeoChatSessionError,
  accountRefusalReason,
  addDebateLobbyHighlight,
  blockDebateUser,
  clearClaimNotInterested,
  completeLocalRecordingUpload,
  connectCalendar,
  createDebateRequest,
  createScheduledDebate,
  disconnectCalendar,
  dismissDebateRequest,
  endDebateTurn,
  getCalendarBusy,
  getDebateActivity,
  getGeoChatSession,
  getRematchLiveKitToken,
  hideDebate,
  isAccountWarmingUp,
  joinDebateQueue,
  listDebateClaims,
  listDebateLobbies,
  listDebateLobbyCalendar,
  listDebatePeople,
  listMatchmakingClaims,
  listNotInterestedClaims,
  listUpcomingDebateRooms,
  markClaimNotInterested,
  notifyClaimResponseIndexed,
  readGeoChatSessionProfile,
  refreshCalendar,
  resetGeoChatSession,
  retryDebatePhaseBoundaryRequest,
  saveOpenRoundPick,
  setDebateLobbyHighlight,
  unhideDebate,
  updateDebateAvailability,
  updateDebateLobby,
} from './api';
import { getGeoChatAccountStatus, resetGeoChatAccountStatusForTests } from './geo-chat-account-status';

const completeRequest = {
  filename: 'recordings/debate-1/recording.webm',
  mime_type: 'video/webm',
  started_at_ms: 1_000,
  ended_at_ms: 11_000,
  duration_seconds: 10,
  byte_size: 42,
  framerate: 29.97,
};

beforeEach(() => {
  resetGeoChatSession();
  window.localStorage.setItem(
    'geo:chat-session',
    JSON.stringify({
      account_key: 'user-a',
      session: {
        access_token: 'access-token',
        refresh_token: 'refresh-token',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      },
    })
  );
});

afterEach(() => {
  resetGeoChatSession();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('geo-chat request errors', () => {
  it('preserves structured API error messages and codes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'invalid_recording', message: 'Invalid frame rate' } }), {
          status: 400,
          statusText: 'Bad Request',
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    await expect(completeLocalRecordingUpload('debate-1', completeRequest, vi.fn(), 'user-a')).rejects.toMatchObject({
      name: 'GeoChatRequestError',
      message: 'Invalid frame rate',
      code: 'invalid_recording',
      status: 400,
    } satisfies Partial<GeoChatRequestError>);
  });

  it('preserves plain-text extraction errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('Failed to deserialize the JSON body: framerate must be a number', {
          status: 422,
          statusText: 'Unprocessable Entity',
          headers: { 'Content-Type': 'text/plain' },
        })
      )
    );

    await expect(completeLocalRecordingUpload('debate-1', completeRequest, vi.fn(), 'user-a')).rejects.toMatchObject({
      message: 'Failed to deserialize the JSON body: framerate must be a number',
      code: null,
      status: 422,
    });
  });

  it('falls back to the HTTP status when the error body is empty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('', {
          status: 503,
          statusText: 'Service Unavailable',
        })
      )
    );

    await expect(completeLocalRecordingUpload('debate-1', completeRequest, vi.fn(), 'user-a')).rejects.toMatchObject({
      message: '503 Service Unavailable',
      code: null,
      status: 503,
    });
  });

  it('reads Retry-After from a 429 as seconds or an HTTP date, without retrying the request', async () => {
    const rateLimited = (retryAfter: string) =>
      new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Too many requests' } }), {
        status: 429,
        statusText: 'Too Many Requests',
        headers: { 'Content-Type': 'application/json', 'Retry-After': retryAfter },
      });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(rateLimited('7'))
      .mockResolvedValueOnce(rateLimited(new Date(Date.now() + 30_000).toUTCString()));
    vi.stubGlobal('fetch', fetch);
    const notify = () => notifyClaimResponseIndexed('space-1', 'claim-1', 'stance', true, vi.fn(), 'user-a');

    await expect(notify()).rejects.toMatchObject({ status: 429, retryAfterMs: 7_000 });
    expect(fetch).toHaveBeenCalledTimes(1);

    const error = await notify().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(GeoChatRequestError);
    expect((error as GeoChatRequestError).retryAfterMs).toBeGreaterThan(28_000);
    expect((error as GeoChatRequestError).retryAfterMs).toBeLessThanOrEqual(30_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('debate phase boundary retries', () => {
  it('retries a readiness error once after the boundary delay', async () => {
    vi.useFakeTimers();
    const request = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new GeoChatRequestError('Not ready', 'rematch_not_ready', 400))
      .mockResolvedValueOnce('ready');

    const result = retryDebatePhaseBoundaryRequest(request);
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(200);

    await expect(result).resolves.toBe('ready');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not retry unrelated request errors', async () => {
    const error = new GeoChatRequestError('Invalid', 'invalid_recording', 400);
    const request = vi.fn<() => Promise<string>>().mockRejectedValue(error);

    await expect(retryDebatePhaseBoundaryRequest(request)).rejects.toBe(error);
    expect(request).toHaveBeenCalledOnce();
  });
});

describe('debate availability', () => {
  it('updates the authenticated availability preference', async () => {
    const activity = {
      online: true,
      available_to_debate: false,
      cooldown_until: null,
      match: null,
      debate: null,
      rematch: null,
    };
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(activity), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    await expect(updateDebateAvailability(false, vi.fn(), 'user-a')).resolves.toEqual(activity);

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/me/debate-availability',
      expect.objectContaining({
        method: 'PUT',
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ available_to_debate: false }),
      })
    );
  });
});

describe('upcoming debate rooms', () => {
  it('asks for reminded lobbies alongside debate rooms', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ rooms: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
    vi.stubGlobal('fetch', fetch);

    await listUpcomingDebateRooms(vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith('http://localhost:8080/me/debate-rooms?include=lobbies', expect.anything());
  });
});

// GEO-3300. The calendar's week reads geo-chat's date range (GEO-3271).
describe('calendar', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('connects with the return URL and the browser-binding cookie', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(json({ authorization_url: 'https://accounts.google.com/o/oauth2/v2/auth?x=1' }));
    vi.stubGlobal('fetch', fetch);

    const result = await connectCalendar('google', 'https://www.geobrowser.io/space/abc?tab=x', vi.fn(), 'user-a');

    expect(result.authorization_url).toBe('https://accounts.google.com/o/oauth2/v2/auth?x=1');
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://localhost:8080/me/calendar/google/connect');
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(JSON.parse(init.body)).toEqual({ return_to: 'https://www.geobrowser.io/space/abc?tab=x' });
  });

  it('surfaces a refresh refusal with its code and Retry-After', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'Slow down' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '30' },
        })
      )
    );

    const error = await refreshCalendar('google', vi.fn(), 'user-a').catch(caught => caught);

    expect(error).toBeInstanceOf(GeoChatRequestError);
    expect(error).toMatchObject({ status: 429, code: 'rate_limited', retryAfterMs: 30_000 });
  });

  it('disconnects with a DELETE that answers no body', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);

    await expect(disconnectCalendar('google', vi.fn(), 'user-a')).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/me/calendar/google',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('puts the provider in each Outlook route', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({ authorization_url: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize' })
      )
      .mockResolvedValueOnce(json({ google: null, microsoft: null }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);

    await connectCalendar('microsoft', 'https://www.geobrowser.io/', vi.fn(), 'user-a');
    await refreshCalendar('microsoft', vi.fn(), 'user-a');
    await disconnectCalendar('microsoft', vi.fn(), 'user-a');

    expect(fetch.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ['http://localhost:8080/me/calendar/microsoft/connect', 'POST'],
      ['http://localhost:8080/me/calendar/microsoft/refresh', 'POST'],
      ['http://localhost:8080/me/calendar/microsoft', 'DELETE'],
    ]);
  });

  it('asks for busy time with encoded bounds', async () => {
    const fetch = vi.fn().mockResolvedValue(json({ intervals: [] }));
    vi.stubGlobal('fetch', fetch);

    await getCalendarBusy({ from: '2026-10-19T04:00:00.000Z', to: '2026-12-19T04:00:00.000Z' }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/me/calendar-busy?from=2026-10-19T04%3A00%3A00.000Z&to=2026-12-19T04%3A00%3A00.000Z',
      expect.anything()
    );
  });
});

describe('debate lobby calendar', () => {
  it('asks for the week as RFC 3339 bounds, encoded', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ lobbies: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
    vi.stubGlobal('fetch', fetch);

    await listDebateLobbyCalendar(
      { from: new Date('2026-10-11T07:00:00Z'), to: new Date('2026-10-18T07:00:00Z') },
      vi.fn(),
      'user-a'
    );

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debate-lobbies/calendar?from=2026-10-11T07%3A00%3A00.000Z&to=2026-10-18T07%3A00%3A00.000Z',
      expect.anything()
    );
  });
});

describe('matchmaking', () => {
  function stubJson(body: unknown) {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('only sends the claim filters that are set', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ search: 'chips', filter: 'debate_now', limit: 20 }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/matchmaking/claims?search=chips&filter=debate_now&limit=20',
      expect.objectContaining({ method: 'GET' })
    );
  });

  // GEO-2658. `/matchmaking/claims` has no ceiling on `search` — it trims, escapes the LIKE
  // wildcards and binds — so this is about the same typed string behaving the same way whichever
  // search box it went into, not about staying inside a limit.
  it('caps an over-long claim search the way the other search box does', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ search: 'a'.repeat(250) }, vi.fn(), 'user-a');

    const url = new URL((fetch.mock.calls[0]?.[0] as string) ?? '');
    expect(url.searchParams.get('search')).toHaveLength(MAX_SEARCH_QUERY_LENGTH);
  });

  // The part that is a correctness fix rather than a consistency one: slicing by code unit would
  // cut a surrogate pair in half, and `URLSearchParams` turns a lone surrogate into a replacement
  // character — a query the server can never match.
  it('never cuts an emoji in half on the way out', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ search: '🎉'.repeat(120) }, vi.fn(), 'user-a');

    const sent = new URL((fetch.mock.calls[0]?.[0] as string) ?? '').searchParams.get('search') ?? '';
    expect(sent).not.toContain('\uFFFD');
    expect([...sent]).toHaveLength(MAX_SEARCH_QUERY_LENGTH);
  });

  it('omits the default "all" filter and unset facets', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ filter: 'all', spaceId: null }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith('http://localhost:8080/matchmaking/claims', expect.anything());
  });

  // GEO-2659 and GEO-2674 moved the scope, the topic filter and this session's exclusions onto the
  // wire. Nothing above reaches the URL for them — the UI suites mock the hook and assert the query
  // object — so a renamed or wrongly joined parameter would be caught by neither.
  it('sends the eligible scope, the topic and the session as query parameters', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims(
      { spaceIds: ['space-1', 'space-2'], topicId: 'topic-ai', rematchSessionId: 'rematch-1' },
      vi.fn(),
      'user-a'
    );

    const url = new URL((fetch.mock.calls[0]?.[0] as string) ?? '');
    expect(url.searchParams.get('space_ids')).toBe('space-1,space-2');
    expect(url.searchParams.get('topic_id')).toBe('topic-ai');
    expect(url.searchParams.get('rematch_session_id')).toBe('rematch-1');
  });

  // Same shape as the space pair, and the same reason to send only one.
  it('sends multiple topics as a joined list', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ topicIds: ['topic-ai', 'topic-health'] }, vi.fn(), 'user-a');

    const url = new URL((fetch.mock.calls[0]?.[0] as string) ?? '');
    expect(url.searchParams.get('topic_ids')).toBe('topic-ai,topic-health');
  });

  it('sends the single topic instead of the list, never both', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ topicId: 'topic-ai', topicIds: ['topic-ai', 'topic-health'] }, vi.fn(), 'user-a');

    const url = new URL((fetch.mock.calls[0]?.[0] as string) ?? '');
    expect(url.searchParams.get('topic_id')).toBe('topic-ai');
    expect(url.searchParams.has('topic_ids')).toBe(false);
  });

  it('omits an empty topic list rather than sending it as no filter', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ topicIds: [] }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith('http://localhost:8080/matchmaking/claims', expect.anything());
  });

  // The two space parameters are OR-merged server-side, so sending both would widen the corpus to
  // the whole eligible set the moment the viewer picked one space out of it.
  it('sends the picked space instead of the scope, never both', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ spaceId: 'space-1', spaceIds: ['space-1', 'space-2'] }, vi.fn(), 'user-a');

    const url = new URL((fetch.mock.calls[0]?.[0] as string) ?? '');
    expect(url.searchParams.get('space_id')).toBe('space-1');
    expect(url.searchParams.has('space_ids')).toBe(false);
  });

  // An empty scope means "no space this viewer may be shown claims from", and the server reads a
  // missing `space_ids` as "no filter" — the exact opposite. The callers hold the query back in
  // that case, and this is the half of the contract that makes their doing so necessary.
  it('omits an empty scope rather than sending it as no filter', async () => {
    const fetch = stubJson({ claims: [], next_cursor: null });

    await listMatchmakingClaims({ spaceIds: [] }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith('http://localhost:8080/matchmaking/claims', expect.anything());
  });

  it('creates a debate request for a claim', async () => {
    const fetch = stubJson({ id: 'request-1' });

    await createDebateRequest({ space_id: 'space-1', claim_entity_id: 'claim-1' }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debate-requests',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ space_id: 'space-1', claim_entity_id: 'claim-1' }),
      })
    );
  });

  it('dismisses a request and optionally drops the claim intent', async () => {
    const fetch = stubJson({ request: {}, match: null, debate: null });

    await dismissDebateRequest('request-1', { remove_intent: true }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debate-requests/request-1/dismiss',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ remove_intent: true }) })
    );
  });

  it('blocks a user', async () => {
    const fetch = stubJson({ blocked: [] });

    await blockDebateUser('user-b', vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/me/debate-blocks/user-b',
      expect.objectContaining({ method: 'PUT' })
    );
  });

  // GEO-2862. Off-chain and private: a plain geo-chat write, no transaction.
  it('marks, clears and lists "Not interested" claims', async () => {
    const response = {
      claims: [{ claim_entity_id: 'claim-1', claim_text: 'A claim', created_at: '2026-10-01T00:00:00Z' }],
    };
    // A fresh Response per call: a body can only be read once.
    const fetch = vi
      .fn()
      .mockImplementation(
        async () =>
          new Response(JSON.stringify(response), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
    vi.stubGlobal('fetch', fetch);

    await expect(markClaimNotInterested('claim-1', vi.fn(), 'user-a')).resolves.toEqual(response);
    await clearClaimNotInterested('claim-1', vi.fn(), 'user-a');
    await listNotInterestedClaims(vi.fn(), 'user-a');

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      'http://localhost:8080/me/not-interested-claims/claim-1',
      expect.objectContaining({ method: 'PUT' })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      'http://localhost:8080/me/not-interested-claims/claim-1',
      expect.objectContaining({ method: 'DELETE' })
    );
    expect(fetch.mock.calls[2][0]).toBe('http://localhost:8080/me/not-interested-claims');
  });
});

describe('debate queue readiness', () => {
  // The endpoint takes no body at all: a body once meant a client-chosen position, and briefly a
  // `source` discriminator for the legacy/hub split that GEO-2514 removed. geo-chat 426s either.
  it('joins with no body', async () => {
    const response = { claim: { id: 'claim-1' }, match: null };
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    await expect(joinDebateQueue('space-1', 'claim-1', vi.fn(), 'user-a')).resolves.toEqual(response);

    expect(fetch).toHaveBeenCalledWith('http://localhost:8080/spaces/space-1/claims/claim-1/debate-queue', {
      method: 'POST',
      headers: { Authorization: 'Bearer access-token' },
      body: undefined,
      signal: undefined,
    });
  });

  it('surfaces a readiness failure rather than retrying it', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'claim response required', code: 'claim_response_required' }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    await expect(joinDebateQueue('space-1', 'claim-1', vi.fn(), 'user-a')).rejects.toBeInstanceOf(GeoChatRequestError);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

// GEO-2725 opened both matchmaking reads to signed-out viewers. The risk in doing that is the
// mirror of the case below: a blanket `auth: 'optional'` would also treat a signed-in viewer's
// failed token exchange as "no account" and fetch anonymously, and that answer would be cached
// under their account key — leaving viewer-relative fields like `can_challenge` quietly wrong.
describe('matchmaking read authentication', () => {
  const okResponse = (body: unknown) =>
    vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );

  beforeEach(() => {
    resetGeoChatSession();
    window.localStorage.removeItem('geo:chat-session');
  });

  it('reads people anonymously when nobody is signed in', async () => {
    const fetch = okResponse({ people: [] });
    vi.stubGlobal('fetch', fetch);

    // Passed but never consulted: with no account there is no exchange to make, which is what
    // keeps this path anonymous rather than merely tokenless.
    const getPrivyIdentityToken = vi.fn();

    await expect(listDebatePeople(getPrivyIdentityToken, null)).resolves.toEqual({ people: [] });
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/matchmaking/people',
      expect.objectContaining({ headers: {} })
    );
    expect(getPrivyIdentityToken).not.toHaveBeenCalled();
  });

  it('does not downgrade a signed-in people request to anonymous when the token exchange fails', async () => {
    const fetch = okResponse({ people: [] });
    vi.stubGlobal('fetch', fetch);
    const getPrivyIdentityToken = vi.fn().mockRejectedValue(new Error('Identity token unavailable'));

    await expect(listDebatePeople(getPrivyIdentityToken, 'user-a')).rejects.toThrow('Identity token unavailable');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reads matchmaking claims anonymously when nobody is signed in', async () => {
    const fetch = okResponse({ claims: [], next_cursor: null });
    vi.stubGlobal('fetch', fetch);

    const getPrivyIdentityToken = vi.fn();

    await expect(listMatchmakingClaims({ filter: 'all' }, getPrivyIdentityToken, null)).resolves.toEqual({
      claims: [],
      next_cursor: null,
    });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/matchmaking/claims'),
      expect.objectContaining({ headers: {} })
    );
    expect(getPrivyIdentityToken).not.toHaveBeenCalled();
  });

  it('does not downgrade a signed-in claims request to anonymous when the token exchange fails', async () => {
    const fetch = okResponse({ claims: [], next_cursor: null });
    vi.stubGlobal('fetch', fetch);
    const getPrivyIdentityToken = vi.fn().mockRejectedValue(new Error('Identity token unavailable'));

    await expect(listMatchmakingClaims({ filter: 'all' }, getPrivyIdentityToken, 'user-a')).rejects.toThrow(
      'Identity token unavailable'
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('editing a lobby', () => {
  // GEO-3540: a PATCH carrying only what changed.
  it('patches the lobby with the fields given', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ lobby_id: 'lobby-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    await updateDebateLobby('lobby-1', { starts_at: '2026-11-01T19:00:00.000Z' }, vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debate-lobbies/lobby-1',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ starts_at: '2026-11-01T19:00:00.000Z' }) })
    );
  });
});

// GEO-3995: placing a highlight, and adding one by graph id.
describe('lobby highlights', () => {
  const answer = () =>
    vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ lobby_id: 'lobby-1', as_of: null, highlights: [], room_vote: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
    );

  it('keeps a plain highlight bodyless, so a geo-chat from before #408 still takes it', async () => {
    const fetch = answer();
    vi.stubGlobal('fetch', fetch);
    await setDebateLobbyHighlight('lobby-1', 'row-1', true, vi.fn(), 'user-a');
    const [, init] = fetch.mock.calls[0]!;
    expect(init).toMatchObject({ method: 'PUT', body: undefined });
    expect(init.headers['Content-Type']).toBeUndefined();
  });

  it('sends a move as an anchor, and never a body on a removal', async () => {
    const fetch = answer();
    vi.stubGlobal('fetch', fetch);
    await setDebateLobbyHighlight('lobby-1', 'row-1', true, vi.fn(), 'user-a', { after: 'row-2' });
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: 'PUT', body: JSON.stringify({ after: 'row-2' }) });

    await setDebateLobbyHighlight('lobby-1', 'row-1', true, vi.fn(), 'user-a', { after: null });
    expect(fetch.mock.calls[1]![1]).toMatchObject({ body: JSON.stringify({ after: null }) });

    await setDebateLobbyHighlight('lobby-1', 'row-1', false, vi.fn(), 'user-a', { after: null });
    expect(fetch.mock.calls[2]![1]).toMatchObject({ method: 'DELETE', body: undefined });
  });

  it('adds by graph id with a POST to the highlights', async () => {
    const fetch = answer();
    vi.stubGlobal('fetch', fetch);
    await addDebateLobbyHighlight('lobby-1', { space_id: 'space', claim_entity_id: 'claim' }, vi.fn(), 'user-a');
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debate-lobbies/lobby-1/highlights',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ space_id: 'space', claim_entity_id: 'claim' }) })
    );
  });
});

// GEO-3289 (geo-chat GEO-3291): the lobby list opens to signed-out visitors the same way.
describe('lobby list authentication', () => {
  beforeEach(() => {
    resetGeoChatSession();
    window.localStorage.removeItem('geo:chat-session');
  });

  it('lists lobbies anonymously when nobody is signed in', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ lobbies: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
    vi.stubGlobal('fetch', fetch);
    const getPrivyIdentityToken = vi.fn();

    await expect(listDebateLobbies(getPrivyIdentityToken, null)).resolves.toEqual({ lobbies: [] });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/debate-lobbies'),
      expect.objectContaining({ headers: {} })
    );
    expect(getPrivyIdentityToken).not.toHaveBeenCalled();
  });

  it('does not downgrade a signed-in lobby list to anonymous when the token exchange fails', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const getPrivyIdentityToken = vi.fn().mockRejectedValue(new Error('Identity token unavailable'));

    await expect(listDebateLobbies(getPrivyIdentityToken, 'user-a')).rejects.toThrow('Identity token unavailable');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('debate lobby calendar authentication (GEO-3517)', () => {
  beforeEach(() => {
    resetGeoChatSession();
    window.localStorage.removeItem('geo:chat-session');
  });

  it('reads the calendar anonymously when nobody is signed in', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ lobbies: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      );
    vi.stubGlobal('fetch', fetch);
    const getPrivyIdentityToken = vi.fn();

    await expect(
      listDebateLobbyCalendar(
        { from: new Date('2026-10-11T07:00:00Z'), to: new Date('2026-10-18T07:00:00Z') },
        getPrivyIdentityToken,
        null
      )
    ).resolves.toEqual({ lobbies: [] });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/debate-lobbies/calendar'),
      expect.objectContaining({ headers: {} })
    );
    expect(getPrivyIdentityToken).not.toHaveBeenCalled();
  });

  it('does not downgrade a signed-in calendar read to anonymous when the token exchange fails', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const getPrivyIdentityToken = vi.fn().mockRejectedValue(new Error('Identity token unavailable'));

    await expect(
      listDebateLobbyCalendar(
        { from: new Date('2026-10-11T07:00:00Z'), to: new Date('2026-10-18T07:00:00Z') },
        getPrivyIdentityToken,
        'user-a'
      )
    ).rejects.toThrow('Identity token unavailable');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('debate claim hydration authentication', () => {
  it('does not silently downgrade a signed-in claim request to anonymous access', async () => {
    resetGeoChatSession();
    window.localStorage.removeItem('geo:chat-session');
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ claims: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);
    const getPrivyIdentityToken = vi.fn().mockRejectedValue(new Error('Identity token unavailable'));

    await expect(listDebateClaims('space-1', ['claim-1'], getPrivyIdentityToken, 'user-a')).rejects.toThrow(
      'Identity token unavailable'
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  /**
   * GEO-2724. `ClaimDebateButton` renders per entity row and asks only for its own claim, so a table
   * of fifty claim entities made fifty requests to an endpoint that takes all fifty ids — each one
   * sending geo-chat to the Knowledge Graph, which is the load it answers 503 to.
   */
  it('collapses concurrent single-claim reads for one space into one request', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ claims: [{ claim_entity_id: 'claim-1' }, { claim_entity_id: 'claim-2' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    const [first, second] = await Promise.all([
      listDebateClaims('space-1', ['claim-1']),
      listDebateClaims('space-1', ['claim-2']),
    ]);

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/spaces/space-1/debate-claims?claim_ids=claim-1%2Cclaim-2',
      expect.objectContaining({ headers: {} })
    );
    // Each caller is answered with what it asked for, not the union. A superset would be a real
    // behaviour change: `claims-page-client` derives its active debates from every row in its
    // response and would pick up a sibling's.
    expect(first.claims.map(claim => claim.claim_entity_id)).toEqual(['claim-1']);
    expect(second.claims.map(claim => claim.claim_entity_id)).toEqual(['claim-2']);
  });

  /** A fresh `Response` per call: these tests make more than one request, and a body reads once. */
  function stubFreshJson(body: unknown) {
    const fetch = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
        )
      );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  const claimRequests = (fetch: ReturnType<typeof vi.fn>) =>
    fetch.mock.calls.filter(([url]) => String(url).includes('/debate-claims'));

  /**
   * The coalescing above is what makes this necessary: callers that each capped themselves at fifty
   * still add up past the cap once their ids are merged for a space, and geo-chat answers a longer
   * list with `400 too_many_claim_ids` — "at most 50 claim IDs may be requested".
   *
   * That failure is worse than one request: `debateQueryNetworkOptions` sets `retry: false`, so the
   * rejection is permanent for its key, and the hub's readiness gate reads `isError` across every
   * batch — one over-long request left every response pill on the tab dead until a refetch.
   *
   * Fifty is the server's number, written out rather than read from the constant, so that the two
   * cannot be wrong together the way they were.
   */
  it('splits a coalesced batch at the cap geo-chat actually enforces', async () => {
    const fetch = stubFreshJson({ claims: [] });
    const ids = Array.from({ length: 120 }, (_, index) => `claim-${index}`);

    await Promise.all(ids.map(claimId => listDebateClaims('space-1', [claimId])));

    const sent = claimRequests(fetch).map(([url]) => new URL(String(url)).searchParams.get('claim_ids')!.split(','));
    expect(sent.every(chunk => chunk.length <= 50)).toBe(true);
    // Every id still asked for, once.
    expect(sent.flat().sort()).toEqual([...ids].sort());
  });

  it('keeps a whole-space read out of the id batch', async () => {
    const fetch = stubFreshJson({ claims: [] });

    // No ids means every claim in the space. Folding that into a batch of ids, or answering it from
    // one, would silently narrow it.
    await Promise.all([listDebateClaims('space-1', []), listDebateClaims('space-1', ['claim-1'])]);

    expect(claimRequests(fetch)).toHaveLength(2);
  });

  it('never answers one account from another account\u2019s response', async () => {
    const fetch = stubFreshJson({ claims: [] });
    const getPrivyIdentityToken = vi.fn().mockResolvedValue('token');

    // Readiness is per viewer, so two identities asking about the same claim are asking different
    // questions and must not share a response.
    await Promise.all([
      listDebateClaims('space-1', ['claim-1'], getPrivyIdentityToken, 'user-a'),
      listDebateClaims('space-1', ['claim-1'], getPrivyIdentityToken, 'user-b'),
    ]);

    expect(claimRequests(fetch)).toHaveLength(2);
  });

  it('keeps anonymous claim browsing available without an authorization header', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ claims: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    await expect(listDebateClaims('space-1', ['claim-1'])).resolves.toEqual({ claims: [] });
    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/spaces/space-1/debate-claims?claim_ids=claim-1',
      expect.objectContaining({ headers: {} })
    );
  });
});

describe('rematch voice tokens', () => {
  it('mints a token for the session with an authenticated bodyless POST', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          token: 'jwt',
          url: 'wss://livekit.test',
          room_name: 'geo-rematch-session-1',
          participant_slot: 2,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetch);

    await expect(getRematchLiveKitToken('session-1', vi.fn(), 'user-a')).resolves.toEqual({
      token: 'jwt',
      url: 'wss://livekit.test',
      room_name: 'geo-rematch-session-1',
      participant_slot: 2,
    });

    expect(fetch).toHaveBeenCalledWith('http://localhost:8080/debate-rematches/session-1/livekit-token', {
      method: 'POST',
      headers: { Authorization: 'Bearer access-token' },
      body: undefined,
      signal: undefined,
    });
  });

  // The dock reads the code to decide between rendering nothing and offering a retry, so it has to
  // survive the request layer intact.
  it('surfaces the backend refusal code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'livekit_not_configured', message: 'No LiveKit' } }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    await expect(getRematchLiveKitToken('session-1', vi.fn(), 'user-a')).rejects.toMatchObject({
      status: 503,
      code: 'livekit_not_configured',
    });
  });
});

describe('claim response indexing notifications', () => {
  it('posts the indexed response snapshot and accepts an empty success response', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);

    await expect(
      notifyClaimResponseIndexed('space-1', 'claim-1', 'stance', false, vi.fn(), 'user-a')
    ).resolves.toBeUndefined();

    expect(fetch).toHaveBeenCalledWith('http://localhost:8080/spaces/space-1/claims/claim-1/response-indexed', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer access-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ response_kind: 'stance', position: false }),
      signal: undefined,
    });
  });

  it('retries transient failures twice before succeeding', async () => {
    vi.useFakeTimers();
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503, statusText: 'Unavailable' }))
      .mockResolvedValueOnce(new Response(null, { status: 503, statusText: 'Unavailable' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);

    const notification = notifyClaimResponseIndexed('space-1', 'claim-1', 'stance', null, vi.fn(), 'user-a');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    await vi.runAllTimersAsync();

    await expect(notification).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('stops retrying when the notification is cancelled', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 503, statusText: 'Unavailable' }));
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();

    const notification = notifyClaimResponseIndexed(
      'space-1',
      'claim-1',
      'stance',
      true,
      vi.fn(),
      'user-a',
      controller.signal
    );
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    controller.abort();

    await expect(notification).rejects.toMatchObject({ name: 'AbortError' });
    await vi.runAllTimersAsync();
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('turn yields', () => {
  it('posts the client cutoff to the addressed turn', async () => {
    const debate = { id: 'debate-1', status: 'in_progress', turn_yields: [] };
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(debate), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    await expect(endDebateTurn('debate-1', 2, 1_784_542_272_505, vi.fn(), 'user-a')).resolves.toEqual(debate);

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debates/debate-1/turns/2/end',
      expect.objectContaining({
        method: 'POST',
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ended_at_ms: 1_784_542_272_505 }),
      })
    );
  });
});

describe('open round picks (GEO-3175)', () => {
  it('puts the pick to the addressed round and returns the debate built for the caller', async () => {
    const debate = { id: 'debate-1', status: 'in_progress', open_rounds: { round_index: 0, my_pick: 'extend' } };
    const fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(debate), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetch);

    await expect(saveOpenRoundPick('debate-1', 0, 'extend', vi.fn(), 'user-a')).resolves.toEqual(debate);

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debates/debate-1/rounds/0/pick',
      expect.objectContaining({
        method: 'PUT',
        headers: {
          Authorization: 'Bearer access-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ pick: 'extend' }),
      })
    );
  });

  it('surfaces the contract’s refusal codes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'round_already_resolved', message: 'Round 0 has resolved.' } }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    await expect(saveOpenRoundPick('debate-1', 0, 'end', vi.fn(), 'user-a')).rejects.toMatchObject({
      code: 'round_already_resolved',
      status: 409,
    });
  });
});

describe('a refused session exchange', () => {
  /**
   * The seam every other test on this branch assumes and none of them touched.
   *
   * The retries, the poll and the hub's setup message all key off `isAccountWarmingUp`, and they
   * were tested against a `GeoChatSessionError` built by hand. So unwrapping the throw in
   * `createGeoChatSession` would have left all of them green while putting the original bug back:
   * a real refusal would arrive as a plain `GeoChatRequestError`, classify as an ordinary failure,
   * and the hub would go back to saying something went wrong. This asks the real endpoint.
   */
  it('is classified as an account geo-chat has not registered yet', async () => {
    window.localStorage.clear();
    resetGeoChatSession();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'account_not_found', message: 'Unknown account' } }), {
          status: 401,
          statusText: 'Unauthorized',
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const error = await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a').catch(
      (thrown: unknown) => thrown
    );

    expect(isAccountWarmingUp(error)).toBe(true);
    expect(error).toMatchObject({ name: 'GeoChatSessionError', status: 401, code: 'account_not_found' });
  });

  /**
   * And the other 401, from the other side of the same seam. A resource refusing the stored session
   * is a session the server has stopped accepting — `debate-gateway` resets it — and waiting that
   * out re-offers rejected credentials for ninety seconds before saying the account is being set up.
   */
  it('is not what a resource refusing the stored session means', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 401, statusText: 'Unauthorized' })));

    const error = await getDebateActivity(vi.fn(), 'user-a').catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(GeoChatRequestError);
    expect(isAccountWarmingUp(error)).toBe(false);
  });
});

describe('GEO-3553 session codes and profile state', () => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const refusal = (code: string) => json({ error: { code, message: 'raw server text' } }, 401);
  const session = (profile?: Record<string, unknown>) => ({
    access_token: 'access',
    refresh_token: 'refresh',
    expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
    ...(profile ? { profile } : {}),
  });
  const pending = {
    state: 'pending',
    profile_space_id: 'space-a',
    person_id: null,
    display_name: null,
    avatar_cid: null,
    pending_since: '2026-11-03T18:00:04Z',
    retry_after_ms: 5000,
  };

  beforeEach(() => {
    window.localStorage.clear();
    resetGeoChatSession();
    resetGeoChatAccountStatusForTests();
  });

  it.each([
    ['no_personal_space', 'setting_up'],
    ['invalid_privy_token', 'setting_up'],
    [null, 'setting_up'],
    ['auth_upstream_failed', 'unreachable'],
  ])('reads a %s refusal as %s and records it', async (code, reason) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(code ? refusal(code) : new Response('', { status: 401, statusText: 'Unauthorized' }))
    );

    const error = await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a').catch(
      (thrown: unknown) => thrown
    );

    expect(accountRefusalReason(error)).toBe(reason);
    expect(getGeoChatAccountStatus('user-a')).toEqual({ kind: 'refused', reason, code });
  });

  it('does not wait on an account with no embedded wallet', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(refusal('no_embedded_wallet')));

    const error = await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a').catch(
      (thrown: unknown) => thrown
    );

    expect(isAccountWarmingUp(error)).toBe(false);
    expect(getGeoChatAccountStatus('user-a')).toEqual({ kind: 'unknown' });
  });

  it('records a pending profile from the session response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(session(pending))));

    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    expect(getGeoChatAccountStatus('user-a')).toEqual({
      kind: 'accepted',
      profile: 'pending',
      pendingSince: '2026-11-03T18:00:04Z',
      retryAfterMs: 5000,
      viewer: { profileSpaceId: 'space-a', personId: null, displayName: null, avatarCid: null },
    });
  });

  it('reads a response without a profile, from older geo-chat, as attached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(session())));

    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    expect(getGeoChatAccountStatus('user-a')).toMatchObject({ kind: 'accepted', profile: 'attached' });
  });

  const attached = { ...pending, state: 'attached', pending_since: null, retry_after_ms: null };
  const errorJson = (status: number, code: string) =>
    new Response(JSON.stringify({ error: { code, message: code } }), { status });

  it('reads the profile with GET /auth/profile without rotating the session', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(session(pending)))
      .mockResolvedValueOnce(json({ profile: attached }));
    vi.stubGlobal('fetch', fetch);
    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    await expect(readGeoChatSessionProfile('user-a', vi.fn().mockResolvedValue('privy-token'))).resolves.toEqual({
      state: 'attached',
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith(
      'http://localhost:8080/auth/profile',
      expect.objectContaining({ method: 'GET', headers: { Authorization: 'Bearer access' } })
    );
    expect(getGeoChatAccountStatus('user-a')).toMatchObject({ kind: 'accepted', profile: 'attached' });
    // Same tokens, new profile.
    expect(JSON.parse(window.localStorage.getItem('geo:chat-session')!)).toMatchObject({
      session: { access_token: 'access', refresh_token: 'refresh', profile: { state: 'attached' } },
    });
  });

  it('refreshes once and retries when the access token is rejected', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(session(pending)))
      .mockResolvedValueOnce(errorJson(401, 'invalid_access_token'))
      .mockResolvedValueOnce(json({ ...session(pending), access_token: 'rotated' }))
      .mockResolvedValueOnce(json({ profile: attached }));
    vi.stubGlobal('fetch', fetch);
    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    await expect(readGeoChatSessionProfile('user-a', vi.fn().mockResolvedValue('privy-token'))).resolves.toEqual({
      state: 'attached',
    });

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'http://localhost:8080/auth/session',
      'http://localhost:8080/auth/profile',
      'http://localhost:8080/auth/session/refresh',
      'http://localhost:8080/auth/profile',
    ]);
    expect(fetch).toHaveBeenLastCalledWith(
      'http://localhost:8080/auth/profile',
      expect.objectContaining({ headers: { Authorization: 'Bearer rotated' } })
    );
  });

  it('drops the profile write when a refresh replaced the session mid-read', async () => {
    const newer = { ...session(pending), access_token: 'newer', refresh_token: 'newer-refresh' };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(session(pending)))
      .mockImplementationOnce(async () => {
        // Another tab, or the pre-expiry refresh, stores a rotated session before this answers.
        window.localStorage.setItem('geo:chat-session', JSON.stringify({ account_key: 'user-a', session: newer }));
        return json({ profile: attached });
      });
    vi.stubGlobal('fetch', fetch);
    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    await expect(readGeoChatSessionProfile('user-a', vi.fn())).resolves.toEqual({ state: 'attached' });

    expect(JSON.parse(window.localStorage.getItem('geo:chat-session')!)).toEqual({
      account_key: 'user-a',
      session: newer,
    });
  });

  it('joins a session exchange already in flight when the access token is rejected', async () => {
    let finishRefresh: (response: Response) => void = () => undefined;
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(session(pending)))
      .mockResolvedValueOnce(errorJson(401, 'invalid_access_token'))
      .mockImplementationOnce(() => new Promise<Response>(resolve => (finishRefresh = resolve)))
      .mockResolvedValueOnce(json({ profile: attached }));
    vi.stubGlobal('fetch', fetch);
    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    const read = readGeoChatSessionProfile('user-a', vi.fn());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    // The gateway asks for a session while the renewal is in flight: it gets the same one.
    const gateway = getGeoChatSession(vi.fn(), 'user-a');
    finishRefresh(json({ ...session(pending), access_token: 'rotated' }));

    await expect(read).resolves.toEqual({ state: 'attached' });
    await expect(gateway).resolves.toMatchObject({ access_token: 'rotated' });
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('passes on a rate limit without refreshing, and keeps the stored session', async () => {
    const limited = new Response(JSON.stringify({ error: { code: 'rate_limited', message: 'slow' } }), {
      status: 429,
      headers: { 'Retry-After': '20' },
    });
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(session(pending)))
      .mockResolvedValueOnce(limited);
    vi.stubGlobal('fetch', fetch);
    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    await expect(readGeoChatSessionProfile('user-a', vi.fn().mockResolvedValue('privy-token'))).resolves.toEqual({
      state: null,
      retryAfterMs: 20_000,
    });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(getGeoChatAccountStatus('user-a')).toMatchObject({ profile: 'pending' });
  });

  it('keeps the stored session when the profile read fails', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json(session(pending)))
      .mockRejectedValueOnce(new Error('offline'));
    vi.stubGlobal('fetch', fetch);
    await getGeoChatSession(vi.fn().mockResolvedValue('privy-token'), 'user-a');

    await expect(readGeoChatSessionProfile('user-a', vi.fn().mockResolvedValue('privy-token'))).resolves.toEqual({
      state: null,
      retryAfterMs: null,
    });

    expect(JSON.parse(window.localStorage.getItem('geo:chat-session')!)).toMatchObject({
      session: { access_token: 'access' },
    });
  });
});

describe('geo-chat session sharing', () => {
  it('exposes the fresh session and its expiry to websocket callers', async () => {
    await expect(getGeoChatSession(vi.fn(), 'user-a')).resolves.toEqual({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
      expires_at: expect.any(String),
    });
  });

  it('never reuses a stored account when an authenticated request has no current account', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);

    await expect(getDebateActivity(vi.fn(), null)).rejects.toThrow('Sign in to use debates.');

    expect(fetch).not.toHaveBeenCalled();
  });

  it('refreshes one session for concurrent callers when expiry is near', async () => {
    window.localStorage.setItem(
      'geo:chat-session',
      JSON.stringify({
        account_key: 'user-a',
        session: {
          access_token: 'stale-access-token',
          refresh_token: 'refresh-token',
          expires_at: new Date(Date.now() + 10_000).toISOString(),
        },
      })
    );
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'fresh-access-token',
          refresh_token: 'fresh-refresh-token',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetch);

    const [first, second] = await Promise.all([
      getGeoChatSession(vi.fn(), 'user-a'),
      getGeoChatSession(vi.fn(), 'user-a'),
    ]);

    expect(first.access_token).toBe('fresh-access-token');
    expect(second.access_token).toBe('fresh-access-token');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not reuse a stored session owned by another account', async () => {
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          access_token: 'user-b-access-token',
          refresh_token: 'user-b-refresh-token',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetch);

    await expect(
      getGeoChatSession(
        vi.fn(async () => 'user-b-identity-token'),
        'user-b'
      )
    ).resolves.toMatchObject({
      access_token: 'user-b-access-token',
    });

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/auth/session',
      expect.objectContaining({ headers: { Authorization: 'Bearer user-b-identity-token' } })
    );
    expect(JSON.parse(window.localStorage.getItem('geo:chat-session')!)).toMatchObject({
      account_key: 'user-b',
      session: { access_token: 'user-b-access-token' },
    });
  });

  it('uses the current account session for authenticated REST requests', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'user-b-access-token',
            refresh_token: 'user-b-refresh-token',
            expires_at: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ recording: {}, debate: {} }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetch);

    await completeLocalRecordingUpload(
      'debate-1',
      completeRequest,
      vi.fn(async () => 'user-b-identity-token'),
      'user-b'
    );

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      'http://localhost:8080/auth/session',
      expect.objectContaining({ headers: { Authorization: 'Bearer user-b-identity-token' } })
    );
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      'http://localhost:8080/debates/debate-1/recordings/local-upload-complete',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer user-b-access-token' }) })
    );
  });

  it('retires an in-flight exchange when the account changes', async () => {
    resetGeoChatSession();
    let resolveFirst!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockReturnValueOnce(new Promise<Response>(resolve => (resolveFirst = resolve)))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            access_token: 'user-b-access-token',
            refresh_token: 'user-b-refresh-token',
            expires_at: new Date(Date.now() + 60_000).toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    vi.stubGlobal('fetch', fetch);

    const first = getGeoChatSession(
      vi.fn(async () => 'user-a-identity-token'),
      'user-a'
    );
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const second = getGeoChatSession(
      vi.fn(async () => 'user-b-identity-token'),
      'user-b'
    );
    await expect(second).resolves.toMatchObject({ access_token: 'user-b-access-token' });

    resolveFirst(
      new Response(
        JSON.stringify({
          access_token: 'user-a-access-token',
          refresh_token: 'user-a-refresh-token',
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    await expect(first).rejects.toThrow('Geo Chat session changed');
    expect(JSON.parse(window.localStorage.getItem('geo:chat-session')!)).toMatchObject({
      account_key: 'user-b',
    });
  });

  it('times out a stalled session exchange', async () => {
    resetGeoChatSession();
    vi.useFakeTimers();
    let requestSignal: AbortSignal | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        requestSignal = init?.signal ?? null;
        return new Promise<Response>(() => undefined);
      })
    );

    const result = expect(
      getGeoChatSession(
        vi.fn(async () => 'identity-token'),
        'user-a'
      )
    ).rejects.toThrow('Geo Chat session request timed out.');
    await vi.advanceTimersByTimeAsync(10_000);

    await result;
    expect((requestSignal as AbortSignal | null)?.aborted).toBe(true);
  });
});

describe('GeoChatSessionError', () => {
  it('keeps the Retry-After delay of the error it wraps', () => {
    const wrapped = new GeoChatSessionError(new GeoChatRequestError('Too many requests', 'rate_limited', 429, 1_500));
    expect(wrapped.retryAfterMs).toBe(1_500);
  });
});

describe('scheduled debate limit', () => {
  it("keeps geo-chat's message and code on a refused invitation", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: 'too_many_open_invitations',
              message:
                'you have 100 invitations to this person waiting for an answer; wait for some to be answered before sending more',
            },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const body = {
      opponent_user_id: 'user-b',
      scheduled_start_at: '2026-09-26T10:00:00.000Z',
      scheduled_end_at: '2026-09-26T10:30:00.000Z',
    };
    const error = await createScheduledDebate(body, vi.fn(), 'user-a').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GeoChatRequestError);
    expect(error).toMatchObject({
      status: 409,
      code: 'too_many_open_invitations',
      message:
        'you have 100 invitations to this person waiting for an answer; wait for some to be answered before sending more',
    });
  });
});

describe('debate visibility (GEO-2785)', () => {
  const visibility = {
    debate_id: '01a0448a-61d3-7101-8434-a20fdadf6f97',
    hidden: true,
    hidden_at: '2026-09-30T18:00:00Z',
    hidden_by_user_id: 'user-1',
    hidden_reason: 'test debate',
  };
  const ok = () =>
    new Response(JSON.stringify(visibility), { status: 200, headers: { 'Content-Type': 'application/json' } });

  it('hides with a trimmed reason, authenticated', async () => {
    const fetch = vi.fn().mockResolvedValue(ok());
    vi.stubGlobal('fetch', fetch);

    await expect(hideDebate('debate-1', '  test debate  ', vi.fn(), 'user-a')).resolves.toEqual(visibility);

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debates/debate-1/hide',
      expect.objectContaining({
        method: 'POST',
        headers: { Authorization: 'Bearer access-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'test debate' }),
      })
    );
  });

  it('sends no reason when the reason is blank', async () => {
    const fetch = vi.fn().mockResolvedValue(ok());
    vi.stubGlobal('fetch', fetch);

    await hideDebate('debate-1', '   ', vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debates/debate-1/hide',
      expect.objectContaining({ body: JSON.stringify({}) })
    );
  });

  it('unhides authenticated, with no body', async () => {
    const fetch = vi.fn().mockResolvedValue(ok());
    vi.stubGlobal('fetch', fetch);

    await unhideDebate('debate-1', vi.fn(), 'user-a');

    expect(fetch).toHaveBeenCalledWith(
      'http://localhost:8080/debates/debate-1/unhide',
      expect.objectContaining({ method: 'POST', headers: { Authorization: 'Bearer access-token' }, body: undefined })
    );
  });

  it('surfaces a refusal as a GeoChatRequestError with its code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'debate_visibility_forbidden', message: 'no' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    await expect(unhideDebate('debate-1', vi.fn(), 'user-a')).rejects.toMatchObject({
      name: 'GeoChatRequestError',
      code: 'debate_visibility_forbidden',
      status: 403,
    });
  });
});
