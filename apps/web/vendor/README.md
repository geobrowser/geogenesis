# Vendored packages

Copied from `geobrowser/web` (branch `dev`) at commit `f3e336d1440b59faeab3639a379061d00066d56a`
(7 Dec 2026). None of them is published to npm yet. Server-only: nothing here may be imported
from a client component.

| Folder | Source | What we use it for |
|---|---|---|
| `relay-service/` | `packages/relay-service/src` (all 5 files) | Service assertions, the signer key (`keyFromSeed`, `signDigest`), `RelayService` sessions |
| `geodb-host/` | `packages/geodb-host/src` (not `worker.ts`, `node.ts`, `node-worker.ts`, `artifact.ts`) and `assets/` | The WASM codec (`encodeRecordedEdit`, `encodeSaveBranch`, `flattenReceipt`) and the WebSocket read client |
| `geoql-state/` | `packages/geoql-state/src` (not `react.ts`) | GeoQL documents (`prepare`, `writeDocument`) and the page reader (`readPage`) |

Changes from the source, all mechanical:

- Relative imports drop their `.ts` suffix (`from "./codec.ts"` → `from "./codec"`), since this app's
  tsconfig does not allow `.ts` import suffixes.
- `geodb-host/host.ts`: two `socket.send(...)` calls cast their bytes to `Uint8Array<ArrayBuffer>`
  for this app's TypeScript DOM types.
- `geodb-host/host.ts`: the worker path takes `options.workerUrl` only; the source's default,
  `new URL("./worker.js", import.meta.url)`, names a file not vendored, which Turbopack refuses to
  build. This app reads in-thread and never passes `Worker`.

`geodb-host/assets/client.json` pins the WASM build (geo-db commit, SHA-256, byte size). The
client is tied to the node's ABI: when the node is upgraded, copy a matching `geodb-host` again
and check `client.json` against the node. Linting is off for this folder (`eslint.config.mjs`).
