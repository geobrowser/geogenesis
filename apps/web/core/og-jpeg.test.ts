import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { ogImageToJpeg } from './og-jpeg';

const png = () =>
  sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } })
    .png()
    .toBuffer()
    .then(buffer => new Response(new Uint8Array(buffer)));

describe('ogImageToJpeg', () => {
  it('sends the given Cache-Control, and none by default', async () => {
    const cached = await ogImageToJpeg(await png(), 'public, s-maxage=300');
    expect(cached.headers.get('content-type')).toBe('image/jpeg');
    expect(cached.headers.get('cache-control')).toBe('public, s-maxage=300');
    expect((await ogImageToJpeg(await png())).headers.get('cache-control')).toBeNull();
  });
});
