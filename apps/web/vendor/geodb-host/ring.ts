/**
 * A single-producer, single-consumer byte ring over a `SharedArrayBuffer`: the main thread
 * (the WebSocket's) produces, the worker (the WASM client's) consumes, blocking in
 * `Atomics.wait` until bytes arrive, since the client package reads its transport synchronously
 * (`client/wasm.zig`: `geodb_host_read` fills a buffer and answers its count, `0` at the peer's
 * close, a negative on a failure).
 *
 * Layout: four `Int32` words (head: the consumer's index; tail: the producer's; state: open,
 * closed or failed; a spare) then `capacity` data bytes. One byte of the capacity is never used,
 * so an empty ring (head == tail) and a full one differ.
 */
export const RING_HEADER_BYTES = 16;
const HEAD = 0;
const TAIL = 1;
const STATE = 2;

export const RingState = { open: 0, closed: 1, failed: 2 } as const;
export type RingStateValue = (typeof RingState)[keyof typeof RingState];

/** A blocking read's answers past a count: nothing left and the peer closed, a failure, a wait that timed out. */
export const ReadResult = { closed: 0, failed: -1, timeout: -2 } as const;

export class Ring {
  readonly header: Int32Array;
  readonly data: Uint8Array;
  readonly capacity: number;

  static create(capacity: number): SharedArrayBuffer {
    if (!Number.isInteger(capacity) || capacity < 2)
      throw new RangeError("A ring holds at least two bytes.");
    return new SharedArrayBuffer(RING_HEADER_BYTES + capacity);
  }

  readonly buffer: SharedArrayBuffer;

  // Explicit fields throughout the package: the worker runs unbundled under Node's type
  // stripping, which rejects constructor parameter properties.
  constructor(buffer: SharedArrayBuffer) {
    this.buffer = buffer;
    this.header = new Int32Array(buffer, 0, RING_HEADER_BYTES / 4);
    this.data = new Uint8Array(buffer, RING_HEADER_BYTES);
    this.capacity = this.data.length;
  }

  state(): RingStateValue {
    return Atomics.load(this.header, STATE) as RingStateValue;
  }

  /** Bytes waiting to be read. */
  used(): number {
    const head = Atomics.load(this.header, HEAD);
    const tail = Atomics.load(this.header, TAIL);
    return (tail - head + this.capacity) % this.capacity;
  }

  /** Bytes the producer may write now. */
  room(): number {
    return this.capacity - 1 - this.used();
  }

  /**
   * The producer's write: as many of `bytes` as fit, in order; the count written. The producer
   * waits for room with `waitForRoom` before pushing the rest, never by blocking its thread.
   */
  push(bytes: Uint8Array): number {
    if (this.state() !== RingState.open) return 0;
    const head = Atomics.load(this.header, HEAD);
    let tail = Atomics.load(this.header, TAIL);
    const room = this.capacity - 1 - ((tail - head + this.capacity) % this.capacity);
    const count = Math.min(room, bytes.length);
    const first = Math.min(count, this.capacity - tail);
    this.data.set(bytes.subarray(0, first), tail);
    if (count > first) this.data.set(bytes.subarray(first, count), 0);
    tail = (tail + count) % this.capacity;
    Atomics.store(this.header, TAIL, tail);
    Atomics.notify(this.header, TAIL);
    return count;
  }

  /** Resolves once the consumer has freed some room, or the ring left the open state. */
  async waitForRoom(): Promise<void> {
    const head = Atomics.load(this.header, HEAD);
    if (this.room() > 0 || this.state() !== RingState.open) return;
    const waitAsync = (Atomics as unknown as { waitAsync?: (a: Int32Array, i: number, v: number, t?: number) => { async: boolean; value: Promise<string> | string } }).waitAsync;
    if (waitAsync) {
      const outcome = waitAsync(this.header, HEAD, head, 1000);
      if (outcome.async) await outcome.value;
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 2));
  }

  /**
   * The consumer's read, blocking: at least one byte into `out` when any arrive within
   * `timeoutMs` (forever by default), else `closed` once the producer closed and nothing is
   * left, `failed` once the producer failed, `timeout` when the wait ran out.
   */
  readBlocking(out: Uint8Array, timeoutMs = Number.POSITIVE_INFINITY): number {
    for (;;) {
      const head = Atomics.load(this.header, HEAD);
      const tail = Atomics.load(this.header, TAIL);
      if (head !== tail) {
        const used = (tail - head + this.capacity) % this.capacity;
        const count = Math.min(used, out.length);
        const first = Math.min(count, this.capacity - head);
        out.set(this.data.subarray(head, head + first), 0);
        if (count > first) out.set(this.data.subarray(0, count - first), first);
        Atomics.store(this.header, HEAD, (head + count) % this.capacity);
        Atomics.notify(this.header, HEAD);
        return count;
      }
      const state = Atomics.load(this.header, STATE);
      if (state === RingState.failed) return ReadResult.failed;
      if (state === RingState.closed) return ReadResult.closed;
      const outcome = Atomics.wait(this.header, TAIL, tail, timeoutMs);
      if (outcome === "timed-out") return ReadResult.timeout;
    }
  }

  /** The producer's close: the consumer reads what is left, then `closed`. */
  close(): void {
    Atomics.compareExchange(this.header, STATE, RingState.open, RingState.closed);
    Atomics.notify(this.header, TAIL);
  }

  /** The producer's failure: the consumer's next read is `failed`. */
  fail(): void {
    Atomics.store(this.header, STATE, RingState.failed);
    Atomics.notify(this.header, TAIL);
  }
}
