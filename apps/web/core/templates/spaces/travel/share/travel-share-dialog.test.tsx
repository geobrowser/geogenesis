import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TravelShareButton } from './travel-share-dialog';

describe('TravelShareButton & TravelShareDialog', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens the Geo-native share sheet and copies the resolved link', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      <TravelShareButton
        variant="hero"
        payload={{
          title: 'Amalfi Coast',
          text: 'Italy · Coastal destination',
          pathOrUrl: '/space/175df800eba94814a18942ac6cfa95bb/de1b89b2b1e84dc1bbcc8f6bb52270b6',
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Share Amalfi Coast' }));

    expect(screen.getByRole('heading', { name: 'Share' })).toBeTruthy();
    expect(screen.getByText('Amalfi Coast')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share on Reddit' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share on X' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Share on LinkedIn' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/space/175df800eba94814a18942ac6cfa95bb/de1b89b2b1e84dc1bbcc8f6bb52270b6`
      );
      expect(screen.getByText('Copied!')).toBeTruthy();
    });
  });

  it('supports copying formatted trip itineraries and opening social composers', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null);

    render(
      <TravelShareButton
        variant="pill"
        payload={{
          title: 'Kyoto & Tokyo',
          text: '3 stops on Geo Travel',
          pathOrUrl: '/space/50c40aa5b7284f6ebcc3c643deaa30f2',
          copyText: 'Kyoto & Tokyo\n1. Sukiyabashi Jiro\n2. Park Hyatt Tokyo',
          copyTextLabel: 'Copy itinerary',
        }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Share Kyoto & Tokyo' }));

    fireEvent.click(screen.getByRole('button', { name: 'Copy itinerary' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        `Kyoto & Tokyo\n1. Sukiyabashi Jiro\n2. Park Hyatt Tokyo\n\n${window.location.origin}/space/50c40aa5b7284f6ebcc3c643deaa30f2`
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Share on X' }));
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('https://twitter.com/intent/tweet?'),
      '_blank',
      'noopener,noreferrer'
    );
  });
});
