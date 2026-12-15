import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { FullScreenVideoViewer } from './editable-fields';

afterEach(cleanup);

describe('FullScreenVideoViewer', () => {
  it('marks itself full-screen, so the debates app’s tab bar and account button step aside', () => {
    render(<FullScreenVideoViewer videoSrc="https://example.com/a.mp4" onClose={() => {}} />);
    const overlay = screen.getByRole('button', { name: 'Close video' }).parentElement;
    expect(overlay).toHaveAttribute('data-full-screen-overlay');
    expect(overlay).toHaveClass('fixed', 'inset-0', 'z-50');
  });
});
