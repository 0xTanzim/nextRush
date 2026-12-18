---
"@nextrush/types": patch
"@nextrush/shared": patch
"@nextrush/router": patch
"@nextrush/core": patch
"@nextrush/runtime": patch
"@nextrush/adapter-node": patch
"@nextrush/adapter-bun": patch
"@nextrush/adapter-deno": patch
"@nextrush/adapter-edge": patch
"@nextrush/adapter-serverless": patch
"@nextrush/body-parser": patch
"@nextrush/rate-limit": patch
"@nextrush/static": patch
"@nextrush/telemetry": patch
"@nextrush/websocket": patch
---

Remediate Red Team findings #129–#141 across routing, runtime, adapters, middleware, telemetry, and WebSocket:

- Seal and audit `stage`-mounted routers and claim child routers mounted via `app.route()` so post-mount `router.use()` mutations fail fast (#130, #139).
- Release WebSocket `maxConnections` upgrade slots on aborted/errored handshakes, wire `WSConnection.off()` listener removal, and enforce `clientTimeout` via `lastPongAt` / `pingSentAt` tracking (note: default dead-client detection shifts from 60s to 90s when `heartbeatInterval` is 30s and `clientTimeout` is 60s) (#129, #137, #141).
- Preserve platform `sourceIp` authority over spoofed `X-Forwarded-For` on serverless events and make numeric proxy trust terminal without falling through to `x-real-ip` across runtime and all adapters (#131, #135, #136).
- Route streamed static responses through `ctx.send(stream)` so status codes and staged headers reach the wire (#132).
- Normalize percent-encoded and Unicode mount prefixes segment-wise during mount-prefix stripping (#133).
- Enforce configured `maxBodySize` as a hard ceiling across `buffer()`, `text()`, `json()`, `stream()`, `readTextMappedWithin()`, `readTextIfProvenWithin()`, `bodyParser()`, and Node `serve()` / `createHandler()` validation (#134).
- Scrub opaque credentials and URL path segments in `@nextrush/telemetry` while preserving framework metadata and Bearer redaction semantics (#138).
- Prevent `MemoryStore` FIFO eviction from resetting active rate-limit quotas under saturation (#140).
