import { afterEach, describe, expect, it, vi } from 'vitest';

import { ingestionPromptText } from './ingestion-prompt';
import { resolveUrlIngestionSeed } from './resolve-url-ingestion-seed';

const url = 'https://example.com/a';
const writeSpace = { spaceId: 'e'.repeat(32), personal: true };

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
    expect(await resolveUrlIngestionSeed(url, 'test', writeSpace)).toEqual({
      mode: 'inject',
      url,
      jobId: 'job-1',
      injectType: 'news-story-single',
      writeSpace,
    });
  });

  it("is a chat seed otherwise, with a non-member's personal space when given", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ route: 'chat' }))
    );
    expect(await resolveUrlIngestionSeed(url, 'test')).toEqual({ mode: 'ingestion', url });
    expect(await resolveUrlIngestionSeed(url, 'test', writeSpace)).toEqual({ mode: 'ingestion', url, writeSpace });
  });
});

describe('ingestionPromptText', () => {
  it('names the space the import goes into', () => {
    expect(ingestionPromptText(url)).toBe(
      'Please ingest this URL into this space and stage the entities: `https://example.com/a`'
    );
    expect(ingestionPromptText(url, { personalSpace: true })).toBe(
      'Please ingest this URL into my personal space and stage the entities: `https://example.com/a`'
    );
  });
});
