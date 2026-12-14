import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { FullScreenVideoViewer } from './editable-fields';

const mocks = vi.hoisted(() => ({ debatesApp: false }));
vi.mock('~/core/environment/app-variant', async importOriginal => ({
  ...(await importOriginal<object>()),
  get IS_DEBATES_APP() {
    return mocks.debatesApp;
  },
}));

afterEach(cleanup);

describe('FullScreenVideoViewer', () => {
  it.each([
    ['over the tab bar and account button in the debates app', true, 'z-100'],
    ['on its own layer in Genesis', false, 'z-50'],
  ])('sits %s', (_, debatesApp, layer) => {
    mocks.debatesApp = debatesApp;
    render(<FullScreenVideoViewer videoSrc="https://example.com/a.mp4" onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Close video' }).parentElement).toHaveClass('fixed', 'inset-0', layer);
  });
});
