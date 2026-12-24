import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { useScrollLock } from '~/core/debates/use-scroll-lock';
import { ENTITY_SIDE_PANEL_LAYER_SELECTOR } from '~/core/utils/entity-side-panel-link';
import { Z_LAYER_CLASS } from '~/core/z-layers';

import { FullScreenVideoViewer, VideoThumbnailWithPlay } from './editable-fields';

afterEach(() => {
  cleanup();
  document.body.style.overflow = '';
});

function openViewer() {
  const { container } = render(
    <div style={{ position: 'relative', zIndex: 0 }}>
      <VideoThumbnailWithPlay videoSrc="https://example.com/clip.mp4" />
    </div>
  );
  fireEvent.click(container.querySelector('button')!);
  return screen.getByRole('button', { name: 'Close video' });
}

function Popup() {
  useScrollLock();
  return null;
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

  it('is not an outside press for the entity side panel it was opened from', () => {
    const closePanel = vi.fn();
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target as Element).closest(ENTITY_SIDE_PANEL_LAYER_SELECTOR)) closePanel();
    };
    document.addEventListener('pointerdown', onPointerDown, true);

    try {
      const { container } = render(
        <div data-entity-side-panel>
          <VideoThumbnailWithPlay videoSrc="https://example.com/clip.mp4" />
        </div>
      );
      fireEvent.click(container.querySelector('button')!);
      const close = screen.getByRole('button', { name: 'Close video' });
      const overlay = close.parentElement!;

      fireEvent.pointerDown(overlay.querySelector('video')!);
      fireEvent.pointerDown(close);
      fireEvent.pointerDown(overlay);

      expect(closePanel).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Video' })).toBe(overlay);
    } finally {
      document.removeEventListener('pointerdown', onPointerDown, true);
    }
  });

  it('marks itself full-screen, so the debates app’s tab bar and account button step aside', () => {
    render(<FullScreenVideoViewer videoSrc="https://example.com/a.mp4" onClose={() => {}} />);
    const overlay = screen.getByRole('button', { name: 'Close video' }).parentElement;
    expect(overlay).toHaveAttribute('data-full-screen-overlay');
    expect(overlay).toHaveClass('fixed', 'inset-0');
  });

  it('lets the page scroll again when it closes before a popup that opened over it', () => {
    const closeViewer = openViewer();
    const popup = render(<Popup />);

    fireEvent.click(closeViewer);
    expect(document.body.style.overflow).toBe('hidden');

    popup.unmount();
    expect(document.body.style.overflow).toBe('');
  });
});
