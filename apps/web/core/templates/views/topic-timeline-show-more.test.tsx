import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { SectionMoreModel, TemplateAddResult, TopicTemplateModel } from '../models';
import { TopicTemplate } from './topic-template';

// The Add event popover's date input looks up the property's display format; no store in this test.
vi.mock('~/core/sync/use-store', async importOriginal => ({
  ...(await importOriginal<typeof import('~/core/sync/use-store')>()),
  useQueryEntity: () => ({ entity: null }),
}));

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }))
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const event = (n: number) => ({
  id: `ev-${n}`,
  when: `Nov ${30 - n}, 2026`,
  title: `Event ${n}`,
  href: `/space/s/ev-${n}`,
});
const events = (count: number) => Array.from({ length: count }, (_, i) => event(i));

const more = (patch: Partial<SectionMoreModel> = {}): SectionMoreModel => ({
  hasMore: true,
  isLoading: false,
  isError: false,
  onShowMore: vi.fn(),
  onRetry: vi.fn(),
  ...patch,
});

const model = (count: number, timelineMore: SectionMoreModel): TopicTemplateModel => ({
  id: 'topic-gaza',
  title: 'Gaza',
  lede: 'The war in Gaza',
  timelineHighlights: events(count),
  timelineMore,
});

const showMore = () => screen.getByRole('button', { name: 'Show more' });
const eventLink = (n: number) => screen.getByText(`Event ${n}`).closest('a');

describe('Topic Timeline Show more (GEO-3920)', () => {
  it('reads more on a press, moves focus to the first new event when it lands, and goes once nothing is left', () => {
    const onShowMore = vi.fn();
    const { rerender } = render(<TopicTemplate model={model(3, more({ onShowMore }))} />);
    showMore().focus();
    fireEvent.click(showMore());
    expect(onShowMore).toHaveBeenCalledTimes(1);

    rerender(<TopicTemplate model={model(5, more({ hasMore: false }))} />);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(eventLink(3)).not.toBeNull();
    expect(document.activeElement).toBe(eventLink(3));
  });

  it('counts an added event drawn above the list, so focus lands on the first new event, not one before it', async () => {
    // A publish that never settles keeps the added row pending at the top of the list.
    const onAddEvent = vi.fn(() => new Promise<TemplateAddResult>(() => {}));
    const callbacks = { onAddEvent, holdAddDraft: vi.fn() };
    const { rerender } = render(<TopicTemplate model={model(3, more())} actionCallbacks={callbacks} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add event' }));
    fireEvent.change(screen.getByPlaceholderText('e.g. UN Security Council adopts resolution'), {
      target: { value: 'Ceasefire signed' },
    });
    await act(async () =>
      fireEvent.click(
        screen.getAllByRole('button', { name: 'Add event' }).find(b => b.getAttribute('type') === 'submit')!
      )
    );
    expect(screen.getByText('Ceasefire signed')).toBeInTheDocument();

    showMore().focus();
    fireEvent.click(showMore());
    rerender(<TopicTemplate model={model(5, more())} actionCallbacks={callbacks} />);
    expect(document.activeElement).toBe(eventLink(3));
  });
});
