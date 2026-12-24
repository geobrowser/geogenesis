import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { rowOpenerClassName } from '~/partials/blocks/table/row-control-styles';

import { Checkbox } from './checkbox';
import { NextButton, PreviousButton } from './table/table-pagination';

afterEach(cleanup);

const OUTLINE_OFF = /(^|\s)([a-z-]+:)*outline-(hidden|none)(\s|$)/;

describe('shared buttons keep the global focus ring', () => {
  it('leaves the outline on for the table page arrows', () => {
    render(
      <>
        <PreviousButton onClick={() => {}} isDisabled={false} />
        <NextButton onClick={() => {}} isDisabled={false} />
      </>
    );

    expect(screen.getByRole('button', { name: 'Previous page' }).className).not.toMatch(OUTLINE_OFF);
    expect(screen.getByRole('button', { name: 'Next page' }).className).not.toMatch(OUTLINE_OFF);
  });

  it('leaves the outline on for the checkbox', () => {
    render(<Checkbox checked={false} aria-label="Select row" />);

    expect(screen.getByRole('button', { name: 'Select row' }).className).not.toMatch(OUTLINE_OFF);
  });

  it('leaves the outline on for the block row icons', () => {
    expect(rowOpenerClassName).not.toMatch(OUTLINE_OFF);
  });
});
