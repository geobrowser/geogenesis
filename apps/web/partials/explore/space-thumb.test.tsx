import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

import { afterEach, describe, expect, it } from 'vitest';

import { SpaceThumb } from './space-thumb';

afterEach(cleanup);

function renderSpaceLink(image: string | null) {
  render(
    <a href="/space/1">
      <SpaceThumb image={image} name="Global Politics" />
      <span>Global Politics</span>
    </a>
  );
}

describe('SpaceThumb', () => {
  it('keeps the fallback initial out of the link name when the space has no image', () => {
    renderSpaceLink(null);

    expect(screen.getByText('G')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleName('Global Politics');
  });

  it('adds nothing to the link name when the space has an image', () => {
    renderSpaceLink('ipfs://bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy');

    expect(document.querySelector('img')).toBeInTheDocument();
    expect(screen.getByRole('link')).toHaveAccessibleName('Global Politics');
  });
});
