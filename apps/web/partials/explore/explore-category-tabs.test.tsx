import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import * as React from 'react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ExploreCategoryTabs } from './explore-category-tabs';

const TABS = [
  { id: null, label: 'Featured' },
  { id: 'a', label: 'Crypto' },
  { id: 'b', label: 'History' },
];

afterEach(cleanup);

function Harness({ onSelect }: { onSelect?: (id: string | null) => void }) {
  const [selected, setSelected] = React.useState<string | null>(null);
  return (
    <ExploreCategoryTabs
      tabs={TABS}
      selectedId={selected}
      onSelect={id => {
        onSelect?.(id);
        setSelected(id);
      }}
    />
  );
}

describe('ExploreCategoryTabs', () => {
  it('is a tablist with one selected, focusable tab', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Debate categories' })).toBeTruthy();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(tab => tab.textContent)).toEqual(['Featured', 'Crypto', 'History']);
    expect(tabs.map(tab => tab.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false']);
    expect(tabs.map(tab => tab.tabIndex)).toEqual([0, -1, -1]);
  });

  it('selects a tab on click', () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));
    expect(onSelect).toHaveBeenCalledWith('b');
    expect(screen.getByRole('tab', { name: 'History' }).getAttribute('aria-selected')).toBe('true');
  });

  it('moves and selects with the arrows, wrapping, and with Home and End', () => {
    render(<Harness />);
    const featured = screen.getByRole('tab', { name: 'Featured' });
    fireEvent.keyDown(featured, { key: 'ArrowLeft' });
    const history = screen.getByRole('tab', { name: 'History' });
    expect(history.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(history);
    fireEvent.keyDown(history, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Featured' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'Featured' }), { key: 'End' });
    expect(screen.getByRole('tab', { name: 'History' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(screen.getByRole('tab', { name: 'History' }), { key: 'Home' });
    expect(screen.getByRole('tab', { name: 'Featured' }).getAttribute('aria-selected')).toBe('true');
  });

  it('keeps the first tab reachable with Tab while the selected one is not in the row yet', () => {
    // A shared link's tab before the featured spaces arrive: only Featured, and it is not selected.
    render(<ExploreCategoryTabs tabs={[TABS[0]!]} selectedId="a" onSelect={() => {}} />);
    const featured = screen.getByRole('tab', { name: 'Featured' });
    expect(featured.getAttribute('aria-selected')).toBe('false');
    expect(featured.tabIndex).toBe(0);
  });
});
