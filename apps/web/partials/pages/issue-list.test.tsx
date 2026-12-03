import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MdResult } from '~/core/pages/markdoc/validate';

import { IssueList } from './issue-list';

afterEach(cleanup);

const result = { errors: [{ line: 3, message: 'bad' }], warnings: [] } as unknown as MdResult;

function renderList(checking: boolean) {
  const onCopy = vi.fn();
  render(
    <IssueList
      result={result}
      online={!checking}
      checking={checking}
      tooLarge={false}
      onPick={() => {}}
      onCopy={onCopy}
    />
  );
  return { onCopy, button: screen.getByRole('button', { name: 'Copy issues' }) };
}

describe('Copy issues', () => {
  it('is disabled while the link check runs, so an incomplete list is not copied', () => {
    const { onCopy, button } = renderList(true);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(onCopy).not.toHaveBeenCalled();
  });

  it('copies once the check has settled', () => {
    const { onCopy, button } = renderList(false);
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    expect(onCopy).toHaveBeenCalledTimes(1);
  });
});
