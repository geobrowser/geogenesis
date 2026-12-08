'use client';

import * as React from 'react';

/**
 * The prototype's search examples (GEO-3965, nav-search.js), word for word: the full question, and
 * the shorter one it types on narrow screens (≤ 440px).
 */
export const SEARCH_TYPING_PROMPTS: ReadonlyArray<readonly [full: string, narrow: string]> = [
  ['The economic world', 'The economic world'],
  ['Who should pay the bill on a first date?', 'Who pays on a first date?'],
  ['Could AI make better decisions than we do?', 'Can AI make better choices?'],
  ['Is ghosting ever the kindest way to end things?', 'Is ghosting ever a kindness?'],
];

const NARROW_QUERY = '(max-width: 440px)';
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
/** The prototype's timings: a letter every 40 ms, 65 after a space, 1.55 s on the whole phrase, 165 ms to clear. */
const LETTER_MS = 40;
const SPACE_MS = 65;
const HOLD_MS = 1550;
const CLEAR_MS = 165;

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

/**
 * The phrase on screen right now: typed out a letter at a time, held, cleared, then the next one.
 * With reduced motion it is the whole phrase, still. `null` while `active` is false, so the field's
 * own placeholder shows.
 */
export function useSearchTypingPrompt(active: boolean): string | null {
  const [index, setIndex] = React.useState(0);
  const [letters, setLetters] = React.useState(3);
  const [reduced] = React.useState(() => matches(REDUCED_MOTION_QUERY));
  const [narrow] = React.useState(() => matches(NARROW_QUERY));

  const prompt = SEARCH_TYPING_PROMPTS[index][narrow ? 1 : 0];

  React.useEffect(() => {
    if (!active || reduced) return;
    const done = letters >= prompt.length;
    const delay = done ? HOLD_MS + CLEAR_MS : prompt[letters - 1] === ' ' ? SPACE_MS : LETTER_MS;
    const timer = window.setTimeout(() => {
      if (done) {
        setIndex(current => (current + 1) % SEARCH_TYPING_PROMPTS.length);
        setLetters(0);
      } else {
        setLetters(current => current + 1);
      }
    }, delay);
    return () => window.clearTimeout(timer);
  }, [active, reduced, letters, prompt]);

  if (!active) return null;
  if (reduced) return `‘${prompt}’`;
  return `‘${prompt.slice(0, letters)}${letters >= prompt.length ? '’' : ''}`;
}

/**
 * "Try ‘…’" over an empty search field, in place of its placeholder. Decorative: the field keeps its
 * own accessible name, and this is hidden from assistive tech.
 */
export function SearchTypingPrompt({ active, className }: { active: boolean; className?: string }) {
  const phrase = useSearchTypingPrompt(active);
  if (phrase === null) return null;

  return (
    <span
      aria-hidden
      data-testid="search-typing-prompt"
      className={
        className ??
        'pointer-events-none absolute inset-y-0 right-3 left-9 flex items-center gap-[0.38em] overflow-hidden text-input whitespace-nowrap text-grey-04'
      }
    >
      <span>Try</span>
      <span className="truncate text-text">{phrase}</span>
    </span>
  );
}
