import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { Z_LAYER_CLASS } from '~/core/z-layers';

import { VideoThumbnailWithPlay } from './editable-fields';

afterEach(cleanup);

function openViewer() {
  const { container } = render(
    <div style={{ position: 'relative', zIndex: 0 }}>
      <VideoThumbnailWithPlay videoSrc="https://example.com/clip.mp4" />
    </div>
  );
  fireEvent.click(container.querySelector('button')!);
  return screen.getByRole('button', { name: 'Close video' });
}

describe('FullScreenVideoViewer', () => {
  it('renders on the body, at the shared viewer layer, out of the field’s stacking context', () => {
    const overlay = openViewer().parentElement!;

    expect(overlay.parentElement).toBe(document.body);
    expect(overlay).toHaveClass(Z_LAYER_CLASS.fullScreenVideoViewer);
    expect(overlay).not.toHaveClass('z-50');
  });

  it('closes from its close button', () => {
    fireEvent.click(openViewer());

    expect(screen.queryByRole('button', { name: 'Close video' })).not.toBeInTheDocument();
  });
});
