/**
 * Direct raw TCP (`tcp://host:port`) and Unix domain socket (`unix:///path`) carrier for
 * `@geo/geodb-host` in Node / Bun (`DR-189` Pillar 4).
 *
 * Implements the binary `WebSocket` surface `GeodbHost` drives (`readyState`, `binaryType`,
 * `onopen`, `onmessage`, `onerror`, `onclose`, `send`, `close`) directly over `node:net`,
 * eliminating HTTP Upgrade, RFC 6455 framing, and per-byte client XOR masking on server-to-node
 * BFF hops while reusing the exact same ABI 4 WASM `PushConnection` framing and cryptography.
 */
import net from "node:net";

type SocketEvent = { readonly data?: unknown };

export type BinarySocket = {
  binaryType: string;
  readonly readyState: number;
  onopen: ((event: SocketEvent) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: SocketEvent) => void) | null;
  send(data: Uint8Array | ArrayBuffer | ArrayBufferView): void;
  close(): void;
};

/** Parses `tcp://host:port` or `unix:///path` into `node:net.createConnection` options. */
export function parseDirectEndpoint(url: string): net.NetConnectOpts {
  if (url.startsWith("unix://")) {
    const path = decodeURIComponent(url.slice("unix://".length));
    if (!path || !path.startsWith("/")) {
      throw new Error(`Invalid unix:// endpoint (expected absolute path): ${url}`);
    }
    return { path };
  }
  if (url.startsWith("unix:")) {
    const path = decodeURIComponent(url.slice("unix:".length));
    if (!path || !path.startsWith("/")) {
      throw new Error(`Invalid unix: endpoint (expected absolute path): ${url}`);
    }
    return { path };
  }
  if (url.startsWith("tcp://")) {
    const parsed = new URL(url);
    const port = Number(parsed.port);
    if (!parsed.hostname || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(`Invalid tcp:// endpoint (expected tcp://host:port): ${url}`);
    }
    // Strip IPv6 brackets that WHATWG URL keeps in `.hostname`.
    const host = parsed.hostname.startsWith("[") && parsed.hostname.endsWith("]")
      ? parsed.hostname.slice(1, -1)
      : parsed.hostname;
    return { host, port };
  }
  throw new Error(`Unsupported direct GeoDB transport scheme: ${url}`);
}

/** Whether `url` selects the raw `node:net` carrier (`tcp://` or `unix:`). */
export function isDirectSocketUrl(url: string): boolean {
  return url.startsWith("tcp://") || url.startsWith("unix:");
}

/** Binary `WebSocket`-compatible wrapper over a raw `node:net.Socket` (`tcp://` or `unix://`). */
export class NodeStreamSocket implements BinarySocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  binaryType = "arraybuffer";
  readyState = NodeStreamSocket.CONNECTING;
  onopen: ((event: SocketEvent) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: SocketEvent) => void) | null = null;

  private readonly socket: net.Socket;
  private closed = false;

  constructor(url: string) {
    const opts = parseDirectEndpoint(url);
    this.socket = net.createConnection(opts);
    if ("host" in opts) this.socket.setNoDelay(true);

    this.socket.on("connect", () => {
      if (this.closed) return;
      this.readyState = NodeStreamSocket.OPEN;
      this.onopen?.({});
    });

    this.socket.on("data", (chunk: Buffer) => {
      if (this.closed) return;
      const view = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
      this.onmessage?.({ data: view });
    });

    this.socket.on("error", (error: Error) => {
      this.onerror?.(error);
    });

    this.socket.on("close", () => {
      if (this.closed && this.readyState === NodeStreamSocket.CLOSED) return;
      this.closed = true;
      this.readyState = NodeStreamSocket.CLOSED;
      this.onclose?.({});
    });
  }

  send(data: Uint8Array | ArrayBuffer | ArrayBufferView): void {
    if (this.readyState !== NodeStreamSocket.OPEN) return;
    if (data instanceof Uint8Array) {
      this.socket.write(data);
    } else if (data instanceof ArrayBuffer) {
      this.socket.write(new Uint8Array(data));
    } else {
      this.socket.write(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.readyState < NodeStreamSocket.CLOSING) {
      this.readyState = NodeStreamSocket.CLOSING;
    }
    this.socket.destroy();
  }
}

/**
 * Returns a `WebSocket`-compatible constructor for `GeodbHost` in Node / Bun: routes `tcp://`
 * and `unix://` endpoints to `NodeStreamSocket` (zero WebSocket framing/masking) and delegates
 * `ws://` / `wss://` endpoints to `baseWebSocket` (default `globalThis.WebSocket`).
 */
export function createNodeWebSocket(
  baseWebSocket: typeof WebSocket = globalThis.WebSocket,
): typeof WebSocket {
  const DispatchingSocket = function (url: string | URL, protocols?: string | string[]) {
    const text = typeof url === "string" ? url : url.toString();
    if (isDirectSocketUrl(text)) return new NodeStreamSocket(text);
    return protocols === undefined ? new baseWebSocket(text) : new baseWebSocket(text, protocols);
  };
  return DispatchingSocket as unknown as typeof WebSocket;
}
