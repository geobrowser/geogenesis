import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  fetchSpaceFeaturedTopics: vi.fn(),
  reportError: vi.fn(),
}));

vi.mock('~/core/io/subgraph/fetch-space-featured-topics', () => ({
  fetchSpaceFeaturedTopics: mocks.fetchSpaceFeaturedTopics,
}));
vi.mock('~/core/telemetry/logger', () => ({ reportError: mocks.reportError }));
vi.mock('./space-featured-topics', () => ({ SpaceFeaturedTopics: () => null }));

const { FEATURED_TOPICS_FETCH_TIMEOUT_MS, SpaceFeaturedTopicsContainer, loadSpaceFeaturedTopics } =
  await import('./space-featured-topics-container');

const SPACE_ID = '89bd89bf28ff8a0963faf92a8c905e20';
const TOPIC_ID = 'a5ba2d1e4ef0475b8d7ed6dd5d1f2c86';
const topic = { id: 'f1e527825abd46caac33d6f4f3b3042e', name: 'Human rights' };

beforeEach(() => {
  mocks.fetchSpaceFeaturedTopics.mockReset().mockResolvedValue([topic]);
  mocks.reportError.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('loadSpaceFeaturedTopics', () => {
  it('asks for this space’s featured topics without the space’s own topic', async () => {
    expect(await loadSpaceFeaturedTopics(SPACE_ID, TOPIC_ID)).toEqual([topic]);
    expect(mocks.fetchSpaceFeaturedTopics).toHaveBeenCalledWith(
      SPACE_ID,
      expect.objectContaining({ excludeTopicId: TOPIC_ID, signal: expect.any(AbortSignal) })
    );
  });

  it('reports a failure and resolves to no topics', async () => {
    mocks.fetchSpaceFeaturedTopics.mockRejectedValue(new Error('Service temporarily unavailable'));

    expect(await loadSpaceFeaturedTopics(SPACE_ID, TOPIC_ID)).toEqual([]);
    expect(mocks.reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tags: { surface: 'space-featured-topics' } })
    );
  });

  it('gives up on a hung request at its deadline, cancels it, and does not report its own deadline', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    mocks.fetchSpaceFeaturedTopics.mockImplementation(
      (_spaceId: string, options: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          signal = options.signal;
          options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        })
    );

    const result = loadSpaceFeaturedTopics(SPACE_ID, TOPIC_ID);
    await vi.advanceTimersByTimeAsync(FEATURED_TOPICS_FETCH_TIMEOUT_MS);

    expect(await result).toEqual([]);
    expect(signal?.aborted).toBe(true);
    expect(mocks.reportError).not.toHaveBeenCalled();
  });

  it('waits no longer than two seconds, since the section pushes the page down when it lands', () => {
    expect(FEATURED_TOPICS_FETCH_TIMEOUT_MS).toBeLessThanOrEqual(2_000);
  });
});

describe('SpaceFeaturedTopicsContainer', () => {
  it('hands the topics to the section', async () => {
    const section = await SpaceFeaturedTopicsContainer({ spaceId: SPACE_ID, spaceTopicId: TOPIC_ID });

    expect(section.props).toEqual({ spaceId: SPACE_ID, topics: [topic] });
  });
});
