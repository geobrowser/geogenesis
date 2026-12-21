import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SEARCH_TYPING_PROMPTS, SearchTypingPrompt } from './search-typing-prompt';

let reducedMotion = false;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion') ? reducedMotion : false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  reducedMotion = false;
});

const phrase = () => screen.getByTestId('search-typing-prompt').textContent;

describe('SearchTypingPrompt', () => {
  it('types the prototype’s examples after "Try", then moves to the next one', () => {
    render(<SearchTypingPrompt active />);
    const [first] = SEARCH_TYPING_PROMPTS[0];
    expect(phrase()).toBe(`Try‘${first.slice(0, 3)}`);

    // One timer per letter, then the phrase holds.
    for (let letter = 3; letter < first.length; letter++) act(() => vi.advanceTimersToNextTimer());
    expect(phrase()).toBe(`Try‘${first}’`);

    act(() => vi.advanceTimersByTime(1550 + 165 - 1));
    expect(phrase()).toBe(`Try‘${first}’`);
    act(() => vi.advanceTimersByTime(1));
    expect(phrase()).toBe('Try‘');
    for (let letter = 0; letter < 3; letter++) act(() => vi.advanceTimersToNextTimer());
    expect(phrase()).toBe(`Try‘${SEARCH_TYPING_PROMPTS[1][0].slice(0, 3)}`);
  });

  it('shows the whole phrase, still, with reduced motion', () => {
    reducedMotion = true;
    render(<SearchTypingPrompt active />);
    expect(phrase()).toBe(`Try‘${SEARCH_TYPING_PROMPTS[0][0]}’`);
    act(() => vi.advanceTimersByTime(10_000));
    expect(phrase()).toBe(`Try‘${SEARCH_TYPING_PROMPTS[0][0]}’`);
  });

  it('gives way to what the reader types', () => {
    const { rerender } = render(<SearchTypingPrompt active />);
    rerender(<SearchTypingPrompt active={false} />);
    expect(screen.queryByTestId('search-typing-prompt')).not.toBeInTheDocument();
  });
});
