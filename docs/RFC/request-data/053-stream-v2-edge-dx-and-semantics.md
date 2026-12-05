# RFC-053: `@nextrush/stream` v2 — Edge-Native Delivery, Pre-First-Byte Error Semantics & Streaming DX

**Status:** Implemented (Track A internals & Track B RFC-053 milestones M1–M5 implemented)  
**Date:** 2026-12-05  
**Profile:** High-impact (public API surface, cross-adapter error/flush semantics, Edge isolate ergonomics)  
**Author:** NextRush Engineering  
**Primary Group:** `request-data/`  
**Related RFCs:** [`RFC-003`](003-stream.md), [`RFC-040`](../runtime-adapters/040-resource-budgets-and-request-path-footprint.md), [`RFC-041`](../runtime-adapters/041-recorded-response-model.md)  

---

## Progress Tracker

`[████████████████████]` `100%` (5/5 milestones complete — Implemented & Verified)

---

## 0. Revision History

- **v1 (2026-12-05):** Initial proposal from Tier 3 `@nextrush/stream` audit across Node `26.12.1`, Bun `1.4.5`, Deno `2.9.8`, and Cloudflare `workerd` (`miniflare`).

---

## 1. Summary (TL;DR)

Track A fixed `@nextrush/stream`'s internal security, backpressure, UTF-8, and adapter transport bottlenecks without changing the sealed public surface. This RFC proposes **Track B**: closing the remaining developer-experience, Edge-deployment, and cross-runtime contract gaps that require public API or observable behavioral changes:

1. **`app.fetch` (`UniversalWebContext`) native streaming:** eliminate the silent `200 OK` empty-body no-op when using zero-boilerplate `export default app`.
2. **Pre-first-byte error propagation parity:** defer `ctx.sendStream(readable)` on Web adapters until the first write (or explicit flush/comment) so `try { await ctx.sse(...) } catch` catches upstream pre-stream failures cleanly across Bun, Deno, Edge, Serverless, and Next.js.
3. **Edge-safe SSE ergonomics:** `SSEStreamWriter.comment(text?)`, `SSEStreamWriter.lastEventId`, request-scoped `heartbeatMs` option, `writeBatch()` for SSE/NDJSON, and safe `sse.consume` handling for `SSEEvent` objects.
4. **Proxy-safe default headers:** evaluate upgrading default SSE `Cache-Control` from `'no-cache'` to `'no-cache, no-transform'` alongside `'X-Accel-Buffering': 'no'`.

---

## 1a. Terminology

- **Pre-first-byte error:** An exception thrown inside the `ctx.sse`/`ctx.stream`/`ctx.ndjson` callback before any chunk or comment has been written to the stream.
- **L1 / L2 transport:** `L1` is the WinterTC-pure Web `ReadableStream` path inside `@nextrush/stream`; `L2` is an optional adapter-owned push/direct sink (`NodeContext` `ServerResponse`, `BunContext` `type: 'direct'`).

---

## 2. Decision Summary

| Area | Current State (Observed) | Proposed Direction (Track B) |
| --- | --- | --- |
| `app.fetch` streaming | `UniversalWebContext` uses `noopStreamRunner` (`200 OK ""` on Node, Bun, `workerd`) | Wire cached-lazy `import('@nextrush/stream')` in `getOrCreateFetchRunner` / `createUniversalFetchHandler` |
| Web pre-first-byte errors | `await ctx.sse()` resolves before callback throws (`status: 200`, stream error) | Defer `sendStream(readable)` until chunk #1 or callback exit; add `flushHeaders` opt-in |
| Keep-alive / proxies | No `comment()` / `heartbeatMs`; `Cache-Control: no-cache` only | Add `writer.comment()`, `heartbeatMs` request-scoped idle `setTimeout`, evaluate `no-transform` |
| Reconnect / batching | No `lastEventId` helper; no `writeBatch()`; `sse.consume` double-wraps `{ event, data }` | Add `writer.lastEventId`, `writeBatch()`, and `SSEEvent` passthrough/guard in `sse.consume` |

---

## 2a. Decision Drivers

1. **Cross-runtime behavioral honesty:** identical `try/catch` and `export default app` semantics across Node, Bun, Deno, Cloudflare Workers, Vercel Edge, Serverless, and Next.js.
2. **Edge isolate safety:** zero module-level timers, zero `node:*` imports, and zero bundle bloat on non-streaming routes (`minimal-edge <= 30 KB gz`, `hello-nextrush-root <= 80 KB`).
3. **LLM / AI SDK ergonomics:** first-class idle heartbeats for proxy/CDN idle timeouts and safe reconnect resume via `Last-Event-ID`.

---

## 3. Problem & Motivation

Empirical probes against the shipped v1 implementation established four gaps outside the sealed internal surface:

1. **`app.fetch` silent data loss (Observed on Node, Bun, and `workerd`):** `createUniversalFetchHandler` instantiates `UniversalWebContext` without `streamRunners`, causing `ctx.sse()`/`ctx.stream()`/`ctx.ndjson()` to invoke `DEFAULT_STREAM_RUNNERS` (`noopStreamRunner`) and return `200 OK` with an empty `""` body.
2. **Pre-first-byte error divergence (Observed on Edge vs Node):** When an upstream SDK call throws inside `ctx.sse(async (writer) => { await llm(); ... })` before writing a token, `await ctx.sse()` resolves immediately on Web adapters (`status: 200`), bypassing the handler's `try/catch` and global error middleware.
3. **Missing SSE production primitives:** Long-lived LLM reasoning streams behind Cloudflare/Nginx/ALB time out without periodic `: keep-alive\n\n` comments (`writer.comment()` / `heartbeatMs`), and handlers must manually read `ctx.get('last-event-id')` for resume.
4. **`SSEStreamWriter.consume()` object footgun:** Passing an `AsyncIterable<SSEEvent>` to `sse.consume()` wraps each event object as `{ data: { event, data } }` instead of emitting the event fields.

---

## 4. Goals & Non-Goals

**Goals:**
- Make `export default app` (`app.fetch`) stream identically to `adapter-edge`, `adapter-bun`, and `adapter-deno`.
- Unify pre-first-byte error propagation across all adapters without deadlocking Web `ReadableStream` backpressure.
- Add additive, WinterTC-pure SSE/NDJSON DX primitives without violating bundle budgets.

**Non-Goals:**
- Server-side SSE event replay buffers or persistent storage.
- Bidirectional streaming (`@nextrush/websocket` owns that).
- Removing `StreamController` / writer-callback model from RFC-003.

---

## 5. Impact

- **Packages affected:** `@nextrush/types`, `@nextrush/stream`, `@nextrush/runtime`, `@nextrush/core`, `@nextrush/adapter-{node,bun,deno,edge,serverless,nextjs}`, `@nextrush/adapter-conformance`.
- **Public API:** Additive extensions to `SSEStreamWriter`, `NDJSONStreamWriter`, `Context.sse/stream/ndjson` options, and `public-surface.test.ts`.
- **Bundle budgets:** Lazy `import('@nextrush/stream')` keeps non-streaming `minimal-edge` and `hello-nextrush-node` unchanged.

---

## 6. Proposed Solution (overview)

1. Wire cached-lazy `streamRunners` inside `createUniversalFetchHandler` (falling back to clear diagnostics if `@nextrush/stream` is absent in standalone `@nextrush/runtime` unit tests that expect `DEFAULT_STREAM_RUNNERS`).
2. Defer `ctx.sendStream(readable)` on Web adapters until the first `write()` / `comment()` (or callback completion for empty streams), resolving the `runStream` promise once streaming starts so backpressure `pull()` never deadlocks while pre-first-byte errors reject `await ctx.sse(...)` cleanly.
3. Add `SSEStreamWriter.comment(text?: string)`, `SSEStreamWriter.lastEventId`, `SSEStreamOptions` (`heartbeatMs`, `flushHeaders`, `highWaterMark`), and `writeBatch()` to `SSEStreamWriter`/`NDJSONStreamWriter`.

---

## 6a. Trade-offs

- **Deferred `sendStream` vs immediate `200` headers:** Deferring `sendStream` until chunk #1 delays response headers during slow upstream TTFT unless the handler calls `await writer.comment('connected')` or sets `{ flushHeaders: true }`. This trade-off is justified because HTTP cannot send a `502`/`500` JSON error once `200 OK` headers are already committed.

---

## 7. Architecture

`app.fetch` -> `createUniversalFetchHandler` -> lazy cached `import('@nextrush/stream')` -> `runStream` (deferred `sendStream` on chunk #1 or `L2` sink on Node/Bun) -> optional idle-resetting `setTimeout` heartbeat inside `StreamController` cleared deterministically on `close()` / `error()` / `onCancel()`.

---

## 7a. Architecture Invariants

- Zero `node:*` imports or module-level timers in `@nextrush/stream`.
- One normalization path (`StreamController.normalize()`) and one lifecycle controller (`StreamController`).
- No deadlock on `ReadableStream` backpressure even when chunk #1 exceeds `highWaterMark`.

---

## 8. Detailed Design

### 8.1 Proposed `@nextrush/types` Extensions
```typescript
export interface StreamOptions {
  highWaterMark?: number;
  flushHeaders?: boolean;
}

export interface SSEStreamOptions extends StreamOptions {
  heartbeatMs?: number;
  heartbeatComment?: string;
}

export interface SSEStreamWriter extends BaseStreamWriter {
  readonly lastEventId: string | undefined;
  comment(text?: string): Promise<void>;
  writeBatch(events: readonly SSEEvent[]): Promise<void>;
  // existing write() & consume() preserved
}

export interface NDJSONStreamWriter extends BaseStreamWriter {
  writeBatch(values: readonly unknown[]): Promise<void>;
  // existing write() & consume() preserved
}
```

### 8.2 Request-Scoped Idle Heartbeat
When `heartbeatMs > 0` is configured on `ctx.sse(run, { heartbeatMs })`, `StreamController` arms a single `setTimeout` (`WINTERCG_ALLOWED_GLOBALS`) that resets whenever `enqueue`/`enqueueText` writes data, emitting `: ${comment}\n\n` only during idle gaps and calling `clearTimeout` synchronously in `_closeState()`.

---

## 9. Alternatives Considered

1. **Keep immediate `sendStream` and document inside-callback `try/catch` only:** Rejected because outer error middleware and `try { await ctx.sse(...) } catch` documented in RFC-003 §6.2 silently fail on Bun/Deno/Edge.
2. **Use `setInterval` at module scope for shared heartbeats:** Rejected to preserve Edge isolate cleanliness and zero idle CPU wakeups.

---

## 10. Rejected Ideas

- **Static import of `@nextrush/stream` inside `@nextrush/runtime`:** Rejected because `runtime` sits below `stream` and minimal non-streaming Edge bundles would absorb unused streaming code.

---

## 11. Risks & Mitigations

- **Risk:** `adversarial-universal-stress-concurrency.test.ts` asserts bare `new UniversalWebContext()` returns `RESOLVED_VOID` when `streamRunners` is omitted. **Mitigation:** Wire lazy stream runners at the `createUniversalFetchHandler` / `application-boot.ts` boundary rather than changing bare `new UniversalWebContext()` default fallback.
- **Risk:** Changing `Cache-Control` from `'no-cache'` to `'no-cache, no-transform'` breaks existing assertions. **Mitigation:** Update `stream.test.ts` and conformance assertions atomically in the RFC-053 PR.

---

## 12. Backward Compatibility & Migration

All `SSEStreamWriter` / `NDJSONStreamWriter` / `StreamOptions` additions are additive and optional. Only two behavioral shifts require minor/explicit release-note callout:
1. Web `ctx.sse()`/`ctx.stream()`/`ctx.ndjson()` deferring `sendStream` until first write (opt-out via `{ flushHeaders: true }`).
2. `Cache-Control: no-cache, no-transform` header string update if adopted.

---

## 13. Cross-Cutting Concerns

- **Security:** `comment(text)` must strip `\r` and `\n` identically to `sanitizeField()` so comments cannot inject SSE fields.
- **Edge Compatibility:** Verified `setTimeout`/`clearTimeout` in `WINTERCG_ALLOWED_GLOBALS` (`wintercg-globals.test.ts`).

---

## 14. Success Metrics

- `app.fetch` SSE/NDJSON/Text parity passes across Node, Bun, Deno, and `workerd`.
- Pre-first-byte `try { await ctx.sse(...) } catch` returns `502`/`500` identically across all 6 adapters.
- Zero regression on `minimal-edge <= 30 KB gz` and `hello-nextrush-node <= 96.0 KB`.

---

## 15. Implementation Plan & Testing

| ID | Milestone | Acceptance / Evidence | Status |
| --- | --- | --- | --- |
| M1 | Wire lazy `@nextrush/stream` in `app.fetch` | `UNIT-FETCH-23` + `workerd` parity verified | Done |
| M2 | Deferred `sendStream` + `flushHeaders` option | Pre-first-byte error tests green across adapters & `BunContext` | Done |
| M3 | `comment()`, `heartbeatMs`, `lastEventId`, `writeBatch()` | Unit + fake-timer leak + security CRLF tests green | Done |
| M4 | `sse.consume` `SSEEvent` handling + `no-transform` | `stream.test.ts` & conformance suite updated | Done |
| M5 | Docs, `public-surface.test.ts`, & benchmarks | `README.md`, `public-surface.test.ts`, budgets verified | Done |

---

## 16. Rollback & Recovery

Each milestone (`M1`–`M4`) is behind additive options or isolated runner hooks and can be reverted independently without touching Track A's internal `L1`/`L2` optimizations.

---

## 17. Future Work

- Re-evaluate `.from().through()` composable stream transforms (RFC-003 §10) once Track B lands.

---

## 18. Open Questions

1. Should `sse.consume()` auto-detect `{ data }` objects as `SSEEvent` or require `{ mode: 'events' }` to avoid breaking callers streaming raw JSON objects?

---

## 19. Decisions Log

- **2026-12-05:** Separated Track A (internal security, UTF-8, `L1`/`L2` performance, Node/Bun/Serverless/Edge fixes) from Track B (`RFC-053`) so non-breaking wins ship immediately.

---

## 20. References

- [`docs/RFC/request-data/003-stream.md`](003-stream.md)
- [`packages/adapters/conformance/src/__tests__/wintercg-globals.test.ts`](../../../packages/adapters/conformance/src/__tests__/wintercg-globals.test.ts)
