import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { LiveIndicator, LiveIndicatorDot } from './live-indicator';

afterEach(cleanup);

describe('LiveIndicator', () => {
  it('draws the dot before its label, with the caller’s sizing', () => {
    render(<LiveIndicator className="px-2 text-metadata">Live · 3 here</LiveIndicator>);
    const pill = screen.getByText('Live · 3 here');
    expect(pill).toHaveClass('bg-green/15', 'text-green-ink', 'px-2', 'text-metadata');
    expect(pill.firstElementChild).toHaveClass('size-1.5', 'bg-green');
    expect(pill.firstElementChild).not.toHaveClass('animate-pulse');
  });

  it('sizes and pulses the dot on request', () => {
    const { container } = render(<LiveIndicatorDot size="md" pulse />);
    expect(container.firstElementChild).toHaveClass('size-2', 'animate-pulse');
  });
});
