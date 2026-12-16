import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { afterEach, expect, it, vi } from 'vitest';

import { SourceCardImage } from './source-card-image';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('loads a publisher preview only when an imageless article is near the viewport', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue({ ok: true, json: async () => ({ preview: { imageUrl: 'https://cdn.example/article.jpg' } }) });
  vi.stubGlobal('fetch', fetch);
  const props = { title: 'Article', pageUrl: 'https://publisher.example/article' };
  const { rerender } = render(<SourceCardImage {...props} enabled={false} />);
  expect(fetch).not.toHaveBeenCalled();
  rerender(<SourceCardImage {...props} enabled />);
  expect(await screen.findByAltText('Article')).toHaveAttribute('src', 'https://cdn.example/article.jpg');
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('prefers the stored cover and tries another IPFS gateway when it fails', () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(<SourceCardImage title="Stored" value="ipfs://QmCover" pageUrl="https://publisher.example/stored" enabled />);
  const image = screen.getByAltText('Stored');
  const first = image.getAttribute('src');
  fireEvent.error(image);
  expect(image.getAttribute('src')).not.toBe(first);
  expect(fetch).not.toHaveBeenCalled();
});
