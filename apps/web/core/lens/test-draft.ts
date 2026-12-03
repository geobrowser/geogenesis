import type { FlagDraft } from './draft';

/** A valid draft as the extension sends it, for tests. */
export function testDraft(overrides: Partial<FlagDraft> = {}): FlagDraft {
  return {
    v: 1,
    flagId: '11111111111111111111111111111111',
    label: 'Dispute',
    note: 'The figure is for 2019, not 2024.',
    page: {
      url: 'https://news.example.com/story?id=7',
      title: 'Wages rose last year',
      entityId: '22222222222222222222222222222222',
    },
    anchor: {
      v: 1,
      quote: { text: 'government raised wages by 10', raised: [[27, 29, 'sup']] },
      prefix: { text: 'In its report the ', raised: [] },
      suffix: { text: ' percent.\nThe next paragraph', raised: [] },
    },
    sources: [{ url: 'https://stats.example.org/wages', entityId: '33333333333333333333333333333333' }],
    claim: null,
    ...overrides,
  };
}

export const CLAIM = {
  entityId: '44444444444444444444444444444444',
  spaceId: '55555555555555555555555555555555',
  name: 'Wages rose 10% last year',
};
