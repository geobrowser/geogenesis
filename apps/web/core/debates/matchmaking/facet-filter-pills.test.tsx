import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ResizeObserverStub, fireResize } from '../resize-observer-fixtures';
import { FacetFilterPills, type FacetPillOption, rowLines } from './facet-filter-pills';

const topics = (n: number): FacetPillOption[] =>
  Array.from({ length: n }, (_, index) => ({
    kind: 'topic',
    id: `t${index}`,
    name: `Topic ${index}`,
    count: n - index,
  }));

const space = (id: string, name: string | null, count: number): FacetPillOption => ({
  kind: 'space',
  id,
  name,
  image: null,
  count,
});

function renderPills(props: Partial<React.ComponentProps<typeof FacetFilterPills>> = {}) {
  const onToggle = vi.fn();
  const onClear = vi.fn();
  render(
    <FacetFilterPills
      analyticsSurface="rematch"
      options={topics(3)}
      pickedIds={[]}
      onToggle={onToggle}
      onClear={onClear}
      {...props}
    />
  );
  return { onToggle, onClear };
}

const row = () => screen.getByRole('group', { name: 'Filter claims' });

/**
 * jsdom lays nothing out, so every width reads zero and every pill fits. This gives each pill a
 * width and the row a width, so the two-line fit has something to fit.
 */
function layOut({ pill, row: rowWidth }: { pill: number; row: number }) {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () =>
      ({ width: pill, height: 28, top: 0, left: 0, right: pill, bottom: 28, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(rowWidth);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('rowLines', () => {
  it('stays at two lines while the picks take a line and a half or less', () => {
    // All + two picks: 100 + 8 + 100 + 8 + 100 = 316 of a 320px line, one line.
    expect(rowLines({ leading: 100, pickedWidths: [100, 100], available: 320 })).toBe(2);
  });

  it('grows a line once the picks run past a line and a half', () => {
    // All + five picks: a full line, then two pills (208px) into the second, 1.65 lines.
    expect(rowLines({ leading: 100, pickedWidths: [100, 100, 100, 100, 100], available: 320 })).toBe(3);
  });

  it('keeps growing a line at a time', () => {
    // Eight picks: three full lines in all, ending past the half of a fourth.
    expect(rowLines({ leading: 100, pickedWidths: Array(10).fill(100), available: 320 })).toBe(5);
  });

  it('stays at two with nothing picked or nothing measured', () => {
    expect(rowLines({ leading: 100, pickedWidths: [], available: 320 })).toBe(2);
    expect(rowLines({ leading: 0, pickedWidths: [0, 0], available: 0 })).toBe(2);
  });
});

describe('FacetFilterPills', () => {
  it('draws All and a pill per option, with no "More" when everything fits', () => {
    renderPills();

    expect(within(row()).getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(row()).getAllByRole('button')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: /More filters/ })).toBeNull();
  });

  it('draws spaces and topics in one row', () => {
    renderPills({ options: [space('s1', 'Crypto', 5), ...topics(2)] });

    expect(within(row()).getByRole('button', { name: /Crypto/ })).toBeInTheDocument();
    expect(within(row()).getByRole('button', { name: /Topic 0/ })).toBeInTheDocument();
  });

  it('hands back the option pressed, and clears everything from All', () => {
    const crypto = space('s1', 'Crypto', 5);
    const { onToggle, onClear } = renderPills({ options: [crypto, ...topics(2)], pickedIds: ['t1'] });

    fireEvent.click(within(row()).getByRole('button', { name: /Crypto/ }));
    expect(onToggle).toHaveBeenCalledWith(crypto);
    expect(within(row()).getByRole('button', { name: /Topic 1/ })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(within(row()).getByRole('button', { name: 'All' }));
    expect(onClear).toHaveBeenCalled();
  });

  it('draws a skeleton for a space whose name has not arrived', () => {
    renderPills({ options: [space('s1', null, 5)] });

    expect(within(row()).getByLabelText('Loading space name')).toBeInTheDocument();
  });

  it('fits two lines and puts the rest behind "More"', () => {
    layOut({ pill: 100, row: 320 });
    renderPills({ options: topics(10) });

    // All, four pills and "More" fill two lines of three.
    expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(4);
    expect(within(row()).getByRole('button', { name: 'More filters (10)' })).toBeInTheDocument();
  });

  it('fits with the 8px gap the row draws', () => {
    // Three 100px pills and two 8px gaps are 316px, past a 315px line, so two to a line: All, two
    // pills and "More". A 6px gap would fit three to a line and draw four pills.
    layOut({ pill: 100, row: 315 });
    renderPills({ options: topics(10) });

    expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(2);
  });

  it('opens every option from "More", and picks from there', () => {
    // The menu's popover measures itself, and jsdom has no ResizeObserver to do it with.
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    layOut({ pill: 100, row: 320 });
    const options = topics(10);
    const { onToggle } = renderPills({ options });

    fireEvent.click(within(row()).getByRole('button', { name: 'More filters (10)' }));
    fireEvent.click(screen.getByRole('button', { name: /Topic 9/ }));

    expect(onToggle).toHaveBeenCalledWith(options[9]);
  });

  it('grows a line when the picks take more than a line and a half', () => {
    layOut({ pill: 100, row: 320 });
    // Five picks after All run 1.65 lines, so the row gets three: picks, then one unpicked pill and
    // "More" on the third line.
    renderPills({ options: topics(10), pickedIds: ['t0', 't1', 't2', 't3', 't4'] });

    expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(7);
    expect(within(row()).getByRole('button', { name: 'More filters (10)' })).toBeInTheDocument();
  });

  it('fits again when a pill changes width, though the row does not', () => {
    ResizeObserverStub.instances = [];
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    // Two 150px pills to a line: All, two pills and "More".
    layOut({ pill: 150, row: 320 });
    renderPills({ options: topics(10) });
    expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(2);

    layOut({ pill: 100, row: 320 });
    const rulerPill = row().parentElement!.lastElementChild!.children[1]!;
    act(() => fireResize(rulerPill));

    expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(4);
  });

  it('fits again once the web fonts have loaded, even if no observer fires', async () => {
    let loaded!: () => void;
    const ready = new Promise<void>(resolve => (loaded = resolve));
    Object.defineProperty(document, 'fonts', { configurable: true, value: { ready } });
    try {
      layOut({ pill: 150, row: 320 });
      renderPills({ options: topics(10) });
      expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(2);

      layOut({ pill: 100, row: 320 });
      await act(async () => {
        loaded();
        await ready;
      });

      expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(4);
    } finally {
      delete (document as { fonts?: unknown }).fonts;
    }
  });

  it('always draws every picked option, however full the row is', () => {
    layOut({ pill: 300, row: 320 });
    renderPills({ options: topics(6), pickedIds: ['t0', 't1', 't2'] });

    expect(within(row()).getAllByRole('button', { name: /^Topic/ })).toHaveLength(3);
  });
});

describe('the "More" menu search', () => {
  it('offers a search field once the list runs past the menu, and narrows by it', () => {
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    layOut({ pill: 100, row: 320 });
    // The menu's own overflow test: a list taller than its viewport.
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(1000);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    renderPills({ options: [space('s1', 'Crypto', 9), ...topics(10)] });

    fireEvent.click(within(row()).getByRole('button', { name: 'More filters (11)' }));
    const field = screen.getByRole('textbox', { name: 'Search spaces and topics' });
    fireEvent.change(field, { target: { value: 'Topic 9' } });

    expect(screen.getByRole('button', { name: /Topic 9/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Topic 8/ })).toBeNull();
  });
});
