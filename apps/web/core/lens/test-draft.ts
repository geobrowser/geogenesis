import type { FlagDraft } from './draft';
import { lensEntityId } from './ids';

export const DRAFT_KEY = 'Hk3v9QpZr2Lw8aT1mNo7Rt';
const SOURCE_URL = 'https://stats.example.org/wages';

/** A valid v1 draft as the extension sends it, for tests. */
export function testWire(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    draftKey: DRAFT_KEY,
    label: 'Dispute',
    note: 'The figure is for 2019, not 2024.',
    page: { url: 'https://news.example.com/story?id=7', title: 'Wages rose last year' },
    anchor: {
      v: 1,
      quote: { text: 'government raised wages by 10', raised: [[27, 29, 'sup']] },
      prefix: { text: 'In its report the ', raised: [] },
      suffix: { text: ' percent.\nThe next paragraph', raised: [] },
    },
    sources: [SOURCE_URL],
    claim: null,
    ...overrides,
  };
}

/** {@link testWire} as the parser returns it, with the flag id derived from the draft key. */
export function testDraft(overrides: Partial<FlagDraft> = {}): FlagDraft {
  return {
    v: 1,
    draftKey: DRAFT_KEY,
    flagId: lensEntityId(DRAFT_KEY, 'flag'),
    label: 'Dispute',
    note: 'The figure is for 2019, not 2024.',
    page: { url: 'https://news.example.com/story?id=7', title: 'Wages rose last year' },
    anchor: {
      v: 1,
      quote: { text: 'government raised wages by 10', raised: [[27, 29, 'sup']] },
      prefix: { text: 'In its report the ', raised: [] },
      suffix: { text: ' percent.\nThe next paragraph', raised: [] },
    },
    sources: [SOURCE_URL],
    claim: null,
    ...overrides,
  };
}

export const CLAIM = {
  entityId: '44444444444444444444444444444444',
  spaceId: '55555555555555555555555555555555',
  name: 'Wages rose 10% last year',
};

const EXACT_QUOTE = 'January 2025 \u2014 while x2';
/** A StoredAnchor in the extension's exact form: em dash, curly quotes, a ligature, NFC, a block edge and a raised run. */
export const EXACT_ANCHOR = {
  v: 1 as const,
  quote: {
    text: EXACT_QUOTE,
    raised: [[EXACT_QUOTE.length - 1, EXACT_QUOTE.length, 'sup']] as [number, number, 'sup'][],
  },
  prefix: { text: 'The \u201coffice\u201d \ufb01gures, caf\u00e9 notes, ', raised: [] },
  suffix: { text: ' ministers said \ufffd.\nNext block', raised: [] },
};
