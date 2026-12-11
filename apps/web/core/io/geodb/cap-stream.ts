export const CAP_EXCEEDED_MESSAGE = 'Image exceeds size cap';

/** Errors the stream once more than `max` bytes have passed, so an oversized image is cut off. */
export function capStream(body: ReadableStream<Uint8Array>, max: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > max) {
          controller.error(new Error(CAP_EXCEEDED_MESSAGE));
          return;
        }
        controller.enqueue(chunk);
      },
    })
  );
}
