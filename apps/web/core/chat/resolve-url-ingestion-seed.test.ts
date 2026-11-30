import { afterEach, describe, expect, it, vi } from 'vitest';

import { ingestionPromptText } from './ingestion-prompt';
import { resolveUrlIngestionSeed } from './resolve-url-ingestion-seed';

const url = 'https://example.com/a';

afterEach(() => vi.unstubAllGlobals());

describe('resolveUrlIngestionSeed', () => {
  it('is an inject seed once the job is submitted', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) =>
        input === '/api/chat/classify-url'
          ? Response.json({ route: 'inject', type: 'news-story-single' })
          : Response.json({ jobId: 'job-1' }, { status: 202 })
      )
    );
    expect(await resolveUrlIngestionSeed(url, 'test')).toEqual({
      mode: 'inject',
      url,
      jobId: 'job-1',
      injectType: 'news-story-single',
    });
  });

  it('is a chat seed otherwise', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ route: 'chat' }))
    );
    expect(await resolveUrlIngestionSeed(url, 'test')).toEqual({ mode: 'ingestion', url });
  });
});

describe('ingestionPromptText', () => {
  it('asks for the URL', () => {
    expect(ingestionPromptText(url)).toBe(
      'Please ingest this URL into this space and stage the entities: `https://example.com/a`'
    );
  });
});
