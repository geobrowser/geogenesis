import sharp from 'sharp';

// next/og (Satori) only emits PNG — a detailed photo cover can exceed 500KB and
// time out on X. Re-encode every OG image to JPEG for small, consistent sizes.
/** `cacheControl` is sent as is: these routes aren't ISR, so the route's `revalidate` sets no header. */
export async function ogImageToJpeg(image: Response, cacheControl?: string): Promise<Response> {
  const png = await image.arrayBuffer();
  const jpeg = await sharp(Buffer.from(png)).jpeg({ quality: 70, mozjpeg: true }).toBuffer();
  const headers: Record<string, string> = { 'Content-Type': 'image/jpeg' };
  if (cacheControl) headers['Cache-Control'] = cacheControl;
  return new Response(new Uint8Array(jpeg), { headers });
}
