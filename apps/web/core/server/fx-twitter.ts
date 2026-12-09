// x.com serves nothing to a plain fetch; FxTwitter answers a post as JSON. Docs: https://github.com/FixTweet/FxTwitter
export type FxTweetMedia = { type?: unknown; url?: unknown };
export type FxTweet = {
  id?: unknown;
  url?: unknown;
  text?: unknown;
  created_at?: unknown;
  created_timestamp?: unknown;
  author?: { name?: unknown; screen_name?: unknown };
  media?: { photos?: FxTweetMedia[]; videos?: FxTweetMedia[] };
  quote?: { text?: unknown; author?: { name?: unknown; screen_name?: unknown } };
  replying_to?: unknown;
};

/** The post, or null when FxTwitter doesn't have it. Throws when it can't be reached in time. */
export async function fetchFxTweet(
  { user, statusId }: { user: string; statusId: string },
  { timeoutMs, userAgent }: { timeoutMs: number; userAgent: string }
): Promise<FxTweet | null> {
  const response = await fetch(
    `https://api.fxtwitter.com/${encodeURIComponent(user)}/status/${encodeURIComponent(statusId)}`,
    {
      headers: { Accept: 'application/json', 'User-Agent': userAgent },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    }
  );
  if (!response.ok) return null;
  const body = (await response.json()) as { code?: unknown; tweet?: FxTweet };
  return body?.code === 200 && body.tweet ? body.tweet : null;
}
