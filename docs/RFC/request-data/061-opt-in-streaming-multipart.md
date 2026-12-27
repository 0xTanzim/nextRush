# RFC-061: `@nextrush/form-data` — Opt-in Streaming Multipart Parser

| Field | Value |
|---|---|
| **RFC ID** | `RFC-061` |
| **Template version** | `vNext` |
| **Status** | `Draft` |
| **Profile** | `Standard` |
| **Created** | `2026-12-23` |
| **Last updated** | `2026-12-23` |
| **Author(s)** | NextRush Architecture Council |
| **Proposal owner** | Maintainer |
| **Decision owner** | Maintainer |
| **Reviewers** | Core / Middleware maintainers |
| **Group** | `request-data` |
| **Affected packages** | `@nextrush/form-data` |
| **Change type** | `Public API`, `Performance`, `Runtime` |
| **Compatibility impact** | `Non-breaking` (opt-in; existing buffered default preserved) |
| **Implementation status** | `Not started` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | `RFC-017` (`BodySource.buffer(limit?)`), `RFC-047` (lazy body parsing) |

**Profile rationale:** Standard profile — additive, opt-in streaming parser path in a single leaf middleware package (`@nextrush/form-data`), with security and memory-bounding implications on untrusted upload streams.

---

## Progress Tracker

**Work progress:** `[░░░░░░░░░░░░░░░░░░░░]` **0%** — **0 / 3** applicable milestones complete  
**RFC status:** `Draft` · **Implementation:** `Not started` · **Updated:** `2026-12-23`  
**Current focus:** Draft RFC review and decision-owner approval  
**Blockers:** Awaiting RFC approval before implementation

---

## 0. Revision History

- **v0.1 — `2026-12-23`**: Initial draft (`FC-TSK-13`).  
  **Why:** `@nextrush/form-data` currently buffers the entire request stream into a single `Uint8Array` before boundary scanning (`packages/middleware/form-data/src/parser.ts:97`), capping peak memory at `O(maxBodySize)` per concurrent upload even when `DiskStorage` or custom streaming `StorageStrategy` is configured.

---

## 1. Summary (TL;DR)

`@nextrush/form-data` currently reads the entire `multipart/form-data` body into memory (`streamToUint8Array(body, limits.maxBodySize)`) before scanning boundaries or writing parts to `StorageStrategy`. For small uploads and in-memory handlers, buffered parsing is simple, fast, and avoids per-chunk state-machine overhead. For large file uploads (tens to hundreds of MiB) backed by disk or object storage, full-body buffering creates peak heap spikes proportional to `concurrent_uploads × maxBodySize` and defeats backpressure from downstream storage.

This RFC proposes an **additive, opt-in streaming mode** (`streaming?: boolean`, default `false`) on `FormDataOptions` and `parseMultipart()` that processes incoming `ReadableStream<Uint8Array>` chunks incrementally using a bounded boundary-overlap window (`O(boundary.length + chunkSize)` retained memory) and streams part payloads directly into `StorageStrategy.handle()`. Existing buffered behavior remains the default so zero existing callers break.

**At a glance**

- **Problem:** Full-body buffering in `parseMultipart()` holds the entire upload in RAM even when `StorageStrategy` streams to disk or object storage.
- **Proposal:** Add an opt-in `streaming: true` mode that scans multipart boundaries incrementally across chunks with bounded tail overlap and true downstream backpressure.
- **Expected outcome:** Peak heap per large upload drops from `O(bodySize)` to `O(chunkSize + maxFieldSize)` while preserving all existing limits, security checks, and buffered defaults.
- **Main cost / constraint:** Incremental state machine adds parser code size and requires strict cleanup of partial files on mid-stream abort or limit violation.
- **Compatibility posture:** Preserve existing behaviour (`streaming: false` default).

**V5 scope note:** Buffered multipart parsing remains the V5 default. Streaming multipart is a proposed post-V5 item and has not been approved for implementation.

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| **Tail overlap window** | At least `boundary.length + 6` bytes retained across consecutive stream chunks, covering the closing delimiter `\r\n--<boundary>--` (76 bytes at the RFC 2046 maximum boundary length of 70). | No |
| **Backpressure** | Pausing pulls from the upstream `ReadableStream<Uint8Array>` until the active `StorageStrategy` finishes consuming the current part chunk. | No |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Request:** Approve adding opt-in incremental streaming multipart parsing (`streaming?: boolean`, default `false`) to `@nextrush/form-data`.
- **Proposed direction:** Introduce a chunked state-machine parser alongside the existing buffered fast path; keep buffered parsing as the default in V5.
- **Breaking change:** `No`
- **Migration required:** `No` (opt-in via `streaming: true`)
- **Expected blast radius:** `Low` — isolated to `@nextrush/form-data`.
- **Conditions for approval:** Reproducible peak-RSS benchmark on Node/Bun/Deno, fuzz/property tests for arbitrary chunk-split boundaries (1-byte to 64 KiB chunks), and verified cleanup of partial storage artifacts on mid-stream errors/aborts.

### 2.2 Decision outcome

- **Outcome:** `Pending`
- **Decision owner:** Maintainer
- **Decision date:** `Pending`
- **Rationale and conditions:** Pending review.

---

## 2a. Decision Drivers

Priority (highest first):

1. **Memory safety under concurrent large uploads** — Prevent OOM/GC stalls when handling large file uploads with disk or external object storage.
2. **Zero regression for existing buffered callers** — Preserve V5 behavior, error codes, and small-payload latency (`streaming: false` default).
3. **Security parity** — Enforce `maxBodySize`, `maxFileSize`, `maxFiles`, `maxFields`, `maxParts`, `maxFieldNameSize`, `maxFieldSize`, `maxHeaderPairs`, forbidden keys (`__proto__`/`constructor`/`prototype`), `allowedTypes`, and RFC 2046 boundary length (`<= 70`) identically in both modes.
4. **Universal Web-standards portability** — Zero `node:*` imports in the parser; operate strictly on Web `ReadableStream<Uint8Array>` and `Uint8Array`.

---

## 3. Problem & Motivation

### 3.1 Current state

In `packages/middleware/form-data/src/parser.ts` (observed at revision `300e05a59686edcd064f575f637fad135090bba1`):

- `parseMultipart(body, boundary, options, precompiled)` unconditionally executes `const data = body instanceof Uint8Array ? body : await streamToUint8Array(body, limits.maxBodySize)` (`parser.ts:97`) before instantiating `BoundaryScanner(boundary)`.
- Even when a caller configures a streaming `StorageStrategy` (such as `DiskStorage` or an S3/R2 multipart uploader), the entire request body is first buffered into a single contiguous `Uint8Array` in heap memory.

### 3.2 Problems

1. **PROB-01 — Heap amplification on large uploads**  
   A 50 MiB file upload allocates at least 50 MiB of contiguous JS heap (plus concatenation copies in `readStreamBounded`) before the first byte is written to disk or object storage (`E-01`). Under 20 concurrent uploads, heap usage spikes past 1 GiB.
2. **PROB-02 — Missing end-to-end backpressure**  
   Because the full stream is drained into RAM before `storage.handle()` is invoked, slow storage sinks cannot apply TCP/stream backpressure to slow or malicious uploaders (`E-01`).

### 3.3 Why now

During the V5-Hardened architecture review, full-body buffering in `@nextrush/form-data` was identified as the primary remaining memory-scaling gap for file-upload workloads. Shipping an opt-in design via RFC keeps V5 strictly non-breaking while establishing a clear, verifiable contract before implementation.

### 3.4 Evidence register

| ID | Claim / observation | Class | Source / reference | Verification state |
|---|---|---|---|---|
| E-01 | `parseMultipart` buffers the entire `ReadableStream<Uint8Array>` into a single `Uint8Array` before boundary scanning | `Observed` | `packages/middleware/form-data/src/parser.ts:97` (`streamToUint8Array`) | `Verified` |
| E-02 | `parseMultipart` already enforces RFC 2046 70-byte boundary cap, null-prototype `fields`, and `FORBIDDEN_KEYS` | `Observed` | `packages/middleware/form-data/src/parser.ts:81-91` | `Verified` |
| E-03 | `StorageStrategy` already accepts a `ReadableStream<Uint8Array>` / part stream contract | `Observed` | `packages/middleware/form-data/src/types.ts` | `Verified` |

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

| ID | Goal / requirement | Priority | Acceptance condition |
|---|---|---|---|
| REQ-01 | Provide opt-in `streaming: true` on `FormDataOptions` with default `false` | `Must` | Existing tests pass unchanged with default options; `streaming: true` routes through the incremental parser |
| REQ-02 | Bound retained parser memory to `O(chunkSize + maxHeaderBytes + maxFieldSize)` for file parts | `Must` | Streaming a 50 MiB upload in 64 KiB chunks into a counting sink retains `< 2 MiB` live delta |
| REQ-03 | Guarantee byte-for-byte parity with buffered mode across arbitrary chunk splits (`1 B` to `64 KiB`) | `Must` | Seeded `fast-check` differential property test proves identical `fields`, `files` metadata/bytes, and error codes |
| REQ-04 | Remove all partial `StorageResult` artifacts on mid-stream error, limit violation, or client abort | `Must` | Fault-injection test proves every returned result is passed to `storage.remove(result)`, and a strategy that rejects before returning a result cleans its own partial artifact before settlement |
| REQ-05 | Zero `node:*` imports in the streaming parser | `Must` | Architecture boundary & runtime conformance checks pass on Node, Bun, Deno, and Edge |

### 4.2 Non-goals

- **OUT-01 — Changing the default `streaming` value to `true` in V5:** Deferred to a future major version after production soaking and benchmark validation.
- **OUT-02 — New cloud storage adapters (S3/R2/GCS):** Out of scope; users already implement `StorageStrategy`.
- **OUT-03 — Changing `ctx.body` / `ctx.files` shape:** Both modes return the exact same `ParsedResult` (`{ files, fields }`).

### 4.3 Constraints

- **Technical:** Runtime-independent Web Streams (`ReadableStream<Uint8Array>`), strict TypeScript, zero `any`, bounded per-part header buffer with a locked `maxHeaderBytes` default of `16_384` bytes.
- **Project:** Must pass `validate:bundle-size`, `validate:architecture-boundaries`, and `AGENTS.md` TDD/property-test standards.
- **External:** RFC 7578 (`multipart/form-data`) and RFC 2046 §5.1.1 (boundary syntax and CRLF rules).

---

## 5. Impact

### 5.1 Affected surface

- **Packages / modules:** `@nextrush/form-data` only.
- **Public APIs / contracts:** Additive optional boolean `streaming?: boolean` on `FormDataOptions` (default `false`).
- **Runtimes / adapters:** All Web-stream runtimes (Node, Bun, Deno, Edge, Serverless).
- **Data / storage:** Existing `StorageStrategy` implementations work unchanged when they consume the part `ReadableStream`.
- **Users / contributors:** Opt-in for users handling large file uploads.
- **Dependencies / integrations:** Zero new dependencies.

### 5.2 Explicitly not affected

- `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/body-parser`, and all runtime adapters.
- All existing `@nextrush/form-data` users who do not set `streaming: true`.

### 5.3 Documentation impact

- **README:** `Yes` — document `streaming?: boolean` option and memory/backpressure trade-off when implemented.
- **ARCHITECTURE:** `Yes` — document the incremental state machine and tail-overlap invariant.
- **Other docs / examples / migration guide:** Large-upload recipe using `DiskStorage` + `streaming: true`.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

| Problem | Requirement | Proposed response | Expected result |
|---|---|---|---|
| PROB-01 | REQ-01, REQ-02 | Add incremental chunked state machine with a `boundary.length + 6` tail overlap (at least 76 bytes for a 70-byte boundary) | Peak memory stays `O(chunkSize)` instead of `O(bodySize)` |
| PROB-02 | REQ-02, REQ-04 | Pipe file part bytes through a bounded pull-driven stream to `storage.handle()` and `await` completion | Slow storage sinks exert backpressure on the upstream request stream |

### 6.2 Design overview

When `options.streaming === true` and `body` is a `ReadableStream<Uint8Array>`:

1. Read chunks sequentially via `body.getReader()`. Track cumulative `totalBytes` against `limits.maxBodySize` on every chunk before processing.
2. Run a 5-state machine: `PREAMBLE -> PART_HEADERS -> PART_BODY_FIELD | PART_BODY_FILE -> EPILOGUE`.
3. In `PART_BODY_FILE`, scan incoming chunks with `BoundaryScanner` while holding back only the trailing `boundary.length + 6` bytes across chunk boundaries. Flush safe prefix slices directly into the active part's `ReadableStream` controller (respecting `controller.desiredSize` backpressure before pulling the next upstream chunk).
4. In `PART_BODY_FIELD`, accumulate UTF-8 bytes up to `limits.maxFieldSize` (rejecting immediately on overflow without buffering further).
5. On any limit error, malformed header, unexpected EOF, or upstream abort, error the active part stream and await the in-flight `StorageStrategy.handle()` operation before parsing rejects. If it resolves, call optional `storage.remove(result)` for the partial result; if it rejects before returning a result, the strategy must remove its own partial artifact. Cancel the upstream reader after the storage operation settles. Parsing must not reject while an in-flight write can still create an untracked partial file.

When `options.streaming !== true` or `body instanceof Uint8Array`, keep the existing buffered `parseMultipart` path untouched.

### 6.3 Scope of the proposal

- **Introduced:** `streaming?: boolean` option on `FormDataOptions`; internal `streaming-parser.ts` module inside `@nextrush/form-data`.
- **Changed:** `parseMultipart()` and `precompileFormDataOptions()` dispatch to the streaming parser when `streaming === true` and `body` is a `ReadableStream`.
- **Preserved:** Buffered default path, all existing `FormDataOptions` limits, error codes, `ParsedResult` shape, and `StorageStrategy` interface.
- **Removed / deprecated:** None.

### 6.4 Solution-space evaluation

| Candidate | Requirements fit | Compatibility / risk | Efficiency / complexity / operations | Decision |
|---|---|---|---|---|
| **A: Opt-in chunked state machine (`streaming?: boolean`)** | Meets REQ-01..05 | Non-breaking; zero risk to existing callers | `O(chunkSize)` memory; moderate internal complexity; zero deps | **Selected** |
| **B: Replace buffered parser unconditionally** | Meets REQ-02..05, violates REQ-01 | Behavioral/perf risk for small-payload callers | Slight per-request overhead on tiny forms | **Rejected** |
| **C: Third-party dependency (e.g., `busboy`)** | Violates REQ-05 (Node streams) | Breaks Edge/Deno portability & zero-dep rule | Adds external dependency & bundle weight | **Rejected** |

- **Hard constraints:** Zero `node:*` imports; zero breaking changes in V5; strict limit enforcement.
- **Selection rationale:** Candidate A captures full memory and backpressure benefits for large uploads without risking regressions on existing small-form workloads.
- **Remaining uncertainty:** Exact per-chunk overhead on small payloads (`< 64 KiB`) — to be measured during implementation before ever considering flipping the default in a future major.

---

## 6a. Trade-offs

| Benefit | Accepted cost / limitation | Why this trade-off is reasonable |
|---|---|---|
| `O(chunkSize)` peak heap + true backpressure | Two parser paths (`buffered` + `streaming`) maintained in `@nextrush/form-data` | Differential `fast-check` property tests lock both paths to identical semantics; small-payload users pay zero state-machine cost |

---

## 7. Architecture

### 7.1 Current architecture (before)

```mermaid
flowchart LR
    Req["ReadableStream (50 MiB)"] --> Buf["streamToUint8Array (50 MiB RAM)"]
    Buf --> Scan["BoundaryScanner over full buffer"]
    Scan --> Storage["StorageStrategy"]
```

### 7.2 Proposed architecture (after)

```mermaid
flowchart LR
    Req["ReadableStream (chunked)"] -->|"streaming: false (default)"| Buf["Buffered parseMultipart"]
    Req -->|"streaming: true"| SM["Streaming State Machine (O(chunk) + tail overlap)"]
    SM -->|"pull-driven backpressure"| Storage["StorageStrategy.handle()"]
    SM -->|"on error/abort"| Cleanup["storage.remove(result) + reader.cancel()"]
```

### 7.3 Architecture rationale

- **Ownership:** `@nextrush/form-data` owns the state machine, tail buffer, and cleanup lifecycle; `StorageStrategy` owns persistence of each part stream.
- **Boundaries:** Remains a leaf middleware package depending only on `@nextrush/types`, `@nextrush/http-codec`, and `@nextrush/stage-meta`.
- **Failure domains:** A mid-stream failure in one upload cleans up only that request's `StorageResult`s and cancels its reader.

### 7.4 Architecture quality review

- **Ownership:** Per-request state only; no shared mutable globals.
- **Concurrency:** Each `parseMultipart()` invocation owns its own reader, tail buffer, and cleanup array.
- **Known anti-patterns:** Avoids unbounded header/field buffering (explicit `maxHeaderBytes: 16_384` and `maxFieldSize` caps) and avoids swallowed cleanup errors.

---

## 7a. Architecture Invariants

| Invariant | Treatment | Evidence / canonical source | Rationale if changed |
|---|---|---|---|
| Runtime independence (no `node:*`) | `Preserved` | `AGENTS.md` §4 | — |
| Prototype-pollution resistance (`NULL_PROTO`, `FORBIDDEN_KEYS`) | `Preserved` | `packages/middleware/form-data/src/parser.ts` | — |
| Buffered default compatibility | `Preserved` | `packages/middleware/form-data/src/parser.ts` | — |

---

## 8. Detailed Design

### 8.1 Public API / contract

**Contract status:** `Proposed new contract`

```ts
// Proposed additive field on FormDataOptions in packages/middleware/form-data/src/types.ts
export interface FormDataOptions {
  // ...existing options unchanged...
  /**
   * Parse multipart/form-data incrementally from the incoming ReadableStream
   * instead of buffering the entire body up to maxBodySize in memory.
   * @default false
   */
  streaming?: boolean;
}
```

### 8.2 Internal components and responsibilities

| Component | Responsibility | Owns state/resources? | Depends on |
|---|---|---|---|
| `streaming-parser.ts` | Chunked state machine, tail-overlap scanning, limit accounting, part stream lifecycle | Yes (per-request reader & overlap buffer) | `BoundaryScanner`, `errors.ts`, `constants.ts` |
| `parser.ts` | Option precompilation & mode dispatch (`streaming ? parseMultipartStreaming : buffered`) | No | `streaming-parser.ts` |

### 8.3 Execution / lifecycle flow

1. Validate `boundary.length <= MAX_BOUNDARY_LENGTH`.
2. Acquire `reader = body.getReader()`.
3. Loop pulling chunks, enforcing `totalBytes <= limits.maxBodySize` before scanning.
4. Transition `PREAMBLE -> PART_HEADERS` on first `--boundary\r\n`; enforce `maxHeaderPairs` and `16 KiB` header-block cap.
5. For file parts: validate `allowedTypes` and `maxFiles`, create a bounded `ReadableStream<Uint8Array>` fed chunk-by-chunk as safe non-boundary slices are emitted, and run `storage.handle()` concurrently while awaiting backpressure when `desiredSize <= 0`.
6. For field parts: validate `FORBIDDEN_KEYS`, `maxFieldNameSize`, `maxFields`, and `maxFieldSize`; decode once the closing boundary is reached.
7. On closing `--boundary--`, finalize all storage promises and return `{ files, fields }`.
8. In `catch`: error the active part stream, await all in-flight storage operations, call optional `storage.remove(result)` for every returned `StorageResult` with `Promise.allSettled`, cancel `reader`, and rethrow the original parser/storage error. A strategy that rejects without returning a `StorageResult` owns cleanup of its own partial artifact.

### 8.4 Data structures and state ownership

- **Data shape:** Fixed-capacity overlap `Uint8Array` of size `boundary.length + 6` per active request (at most 76 bytes); per-part header buffer capped at `16_384` bytes.
- **Owner and lifetime:** Created inside `parseMultipartStreaming()`, released on return or `finally`.

### 8.5 Error handling and failure semantics

| Condition | Expected behaviour | Observable result | Recovery / cleanup |
|---|---|---|---|
| `totalBytes > maxBodySize` | Abort immediately without reading further chunks | `FormDataError` (`BODY_TOO_LARGE`, 413) | Cancel upstream reader; remove every returned `StorageResult` |
| `fileBytes > maxFileSize` | Error active part stream and stop reading | `FormDataError` (`FILE_TOO_LARGE`, 413) | Abort in-flight storage, await its result, then remove completed + partial files |
| Missing closing boundary (truncated stream) | Reject on EOF | `FormDataError` (`PARSE_ERROR`, 400) | Abort in-flight storage, await its result, then remove completed + partial files |
| Storage sink throws | Propagate error and stop pulling upstream | Original or wrapped error | Cancel upstream reader + remove prior results |

### 8.6 Edge cases and boundaries

| Scenario | Expected behaviour | Verification reference |
|---|---|---|
| Boundary split byte-by-byte (`1 B` chunks) | Parsed identically to buffered mode | REQ-03 (Pending) |
| Boundary appears partially inside file payload (`--bound` followed by non-matching byte) | Emitted verbatim as file bytes | REQ-03 (Pending) |
| Empty file (`0 B`) or empty field | Preserved identically to buffered mode | REQ-03 (Pending) |
| Upstream `ReadableStream` errors mid-file | All prior & partial files cleaned up; no unhandled rejection | REQ-04 (Pending) |

### 8.7 Usage examples

```ts
// Example status: Proposed
import { formData } from '@nextrush/form-data';
import { DiskStorage } from '@nextrush/form-data/disk';

app.post(
  '/upload',
  formData({
    streaming: true,
    storage: new DiskStorage({ destination: '/tmp/uploads' }),
    maxFileSize: 100 * 1024 * 1024,
    maxBodySize: 200 * 1024 * 1024,
  }),
  (ctx) => ctx.json({ files: ctx.files }),
);
```

### 8.8 Resource and performance considerations

Expected peak retained memory for a single 50 MiB file upload drops from `>= 50 MiB` to `O(chunkSize)` (`~64–256 KiB`). Exact throughput and RSS numbers are `Unknown` until measured in M-02.

### 8.9 Algorithm and complexity assessment

- **Time complexity:** `O(N)` over total body bytes `N` (linear Boyer-Moore-Horspool / `BoundaryScanner` scan with zero quadratic rescanning of already-emitted bytes).
- **Space complexity:** `O(chunkSize + boundary.length + maxFieldSize)` for file uploads.

### 8.10 Architecture and design anti-pattern review

Checked against: unbounded queues (prevented via pull-driven backpressure), hidden mutable state (none), runtime leakage (Web Streams only), swallowed errors (cleanup runs via `allSettled` and primary error is always rethrown).

---

## 9. Alternatives Considered

### 9.1 Unconditional replacement of buffered parser

- **Approach:** Delete buffered path and always stream.
- **Advantages:** Single parser implementation.
- **Disadvantages:** Risks latency regressions on tiny forms (`< 16 KiB`) and breaks subtle timing assumptions in existing V5 apps.
- **Why not selected:** Violates V5 non-breaking posture; opt-in allows real-world validation first.

### 9.2 Status quo / do nothing

- **Outcome:** All uploads remain fully buffered in RAM.
- **Cost of no change:** Large uploads with `DiskStorage` or object storage remain vulnerable to heap exhaustion under concurrency.

---

## 10. Rejected Ideas

- **Using Node `stream.Transform` / `busboy`** — Rejected because `@nextrush/form-data` is a runtime-independent middleware package supporting Bun, Deno, and Edge Workers.

---

## 11. Risks & Mitigations

| ID | Failure scenario | Likelihood / impact | Detection / mitigation | Owner / residual risk |
|---|---|---|---|---|
| RISK-01 | Off-by-one bug corrupts file bytes when boundary splits across chunks | Medium / High | Seeded `fast-check` differential fuzzing against buffered parser across chunk sizes `1..65536` | Maintainer; low residual risk after fuzzing |
| RISK-02 | Deadlock between upstream reader loop and downstream `storage.handle()` | Medium / High | Explicit pull-driven queue with `Promise.race` / error propagation and timeout tests | Maintainer; verified via slow-sink backpressure tests |
| RISK-03 | Partial temp files leaked on mid-stream abort | Low / Medium | `finally`/`catch` cleanup verification with fault-injecting mock storage | Maintainer; low |

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

| Surface | Impact | Evidence / rationale |
|---|---|---|
| Public API / types | `Additive` | Single optional `streaming?: boolean` field (default `false`) |
| Runtime / adapters | `None` | Uses Web `ReadableStream<Uint8Array>` already accepted by `parseMultipart` |
| Configuration / errors | `Compatible` | Reuses existing `FormDataError` codes |
| Persisted data / wire format | `None` | Standard RFC 7578 multipart |
| Downstream packages / plugins | `None` | Leaf middleware package |

### 12.2 Legacy and deprecated behaviour

| Existing path / contract | Classification | Current support commitment | Proposed treatment | Evidence / usage |
|---|---|---|---|---|
| Buffered `parseMultipart()` (`streaming: false`) | `Supported` | V5 stable | `Preserve` | Existing `@nextrush/form-data` test suite |

### 12.3 Compatibility strategy

**Chosen strategy:** Additive opt-in flag (`streaming?: boolean`, default `false`).  
**Complexity guard:** Differential property test keeps both paths semantically locked; a future major RFC can evaluate retiring the buffered path once streaming matches or beats small-payload latency.

### 12.4 Upgrade, downgrade, and version-skew behaviour

Not applicable — stateless request-scoped middleware with no persisted state.

---

## 13. Cross-Cutting Concerns

- **13.1 Security and privacy:** Enforces identical `maxBodySize`, `maxFileSize`, `maxFiles`, `maxFields`, `maxParts`, `maxFieldNameSize`, `maxFieldSize`, `maxHeaderPairs`, `maxHeaderBytes: 16_384` header cap, `FORBIDDEN_KEYS`, and `allowedTypes` limits as buffered mode; terminates reading immediately on first violation.
- **13.2 Reliability and concurrency:** Per-request isolated state; deterministic `reader.cancel()` and `storage.remove(result)` for returned results on any failure; the storage strategy removes partial artifacts when it rejects before returning a result.
- **13.3 Performance and scalability:** Bounded heap per upload; avoids large contiguous `Uint8Array` reallocations.
- **13.4 Runtime, portability and dependencies:** Web Streams only; zero `node:*` imports; zero new dependencies.
- **13.5 Observability and operability:** Emits existing `FormDataError` diagnostics; no new high-cardinality telemetry.

---

## 14. Success Metrics

| Requirement | Success condition | How it is measured / verified | Baseline | Target |
|---|---|---|---|---|
| REQ-01 | Default buffered tests unchanged; `streaming: true` opt-in works | `pnpm --filter @nextrush/form-data test` | Existing suite green | 100% existing + new streaming suite pass |
| REQ-02 | Peak RSS delta bounded for 50 MiB upload | Dedicated memory test with 64 KiB chunks | `>= 50 MiB` (buffered) | `< 2 MiB` live delta |
| REQ-03 | Differential parity across random chunk splits | Seeded `fast-check` suite (`>= 200` runs) | N/A | 0 mismatches |
| REQ-04 | Zero leaked storage handles/files on mid-stream fault | Fault-injection test suite | N/A | 100% cleanup calls verified |

---

## 15. Implementation Plan & Testing

### 15.1 Milestones

| ID | Outcome / owner / dependency | Checkable exit condition | Status | Evidence / blocker |
|---|---|---|---|---|
| M-01 | Streaming state machine & differential property tests; owner: TBD; depends on: RFC approval | `fast-check` differential suite green across `1 B..64 KiB` chunk splits | `⬜ Not started` | Blocked on RFC approval |
| M-02 | Backpressure, fault-cleanup & 50 MiB peak-memory verification; owner: TBD; depends on: M-01 | Memory & fault-injection tests green on Node, Bun, Deno | `⬜ Not started` | — |
| M-03 | Docs (`README.md`, `ARCHITECTURE.md`) & bundle-size verification; owner: TBD; depends on: M-02 | `pnpm validate:bundle-size` & `pnpm docs:sync:check` pass | `⬜ Not started` | — |

### 15.2 Delivery sequence

```mermaid
flowchart TD
    M1["M-01: Streaming parser + differential fuzzing"] --> M2["M-02: Backpressure, cleanup & memory proof"]
    M2 --> M3["M-03: Docs & bundle verification"]
```

### 15.3 Testing and verification strategy

| Requirement / risk | Verification method | Test level | Pass condition | Evidence location |
|---|---|---|---|---|
| REQ-03 / RISK-01 | Seeded `fast-check` differential test vs buffered parser | Property / Unit | Identical fields, file bytes, and errors | Pending (`M-01`) |
| REQ-02 / RISK-02 | 50 MiB upload with slow sink backpressure | Integration | Peak heap delta `< 2 MiB`, no deadlock | Pending (`M-02`) |
| REQ-04 / RISK-03 | Mid-stream abort & limit-overflow cleanup tests | Unit / Integration | `remove(result)` invoked for every stored part | Pending (`M-02`) |

### 15.4 Backward-compatibility and regression test plan

All existing `@nextrush/form-data` tests run unmodified against `streaming: false` (default) and are mirrored against `streaming: true` where applicable.

---

## 16. Rollback & Recovery

Opt-in flag (`streaming: false` default). Any consumer experiencing issues disables `streaming: true` with zero data migration or downtime.

---

## 17. Future Work

- Evaluate making `streaming: true` the default in a future major version (V6+) once production soak and small-payload benchmarks confirm parity.

---

## 18. Open Questions

| ID | Question | Blocks / status | Owner / needed by |
|---|---|---|---|
| Q-01 | Should `MemoryStorage` reject or warn when paired with `streaming: true` (since `MemoryStorage` still buffers each file in RAM), or remain silently allowed? | Implementation; Open | Maintainer; before M-01 |
| Q-02 | Should `maxHeaderBytes` per part be configurable on `FormDataOptions` or fixed at `16_384` bytes? | Resolved | Fixed at `16_384` bytes by this RFC; before M-01 |

---

## 19. Decisions Log

| Date / ID | Question / topic | Decision | Rationale / consequence | Owner |
|---|---|---|---|---|
| `2026-12-23 · DEC-01` | Default mode in V5 | Keep `streaming: false` default | Preserves V5 compatibility and small-payload fast path; large-upload users opt in explicitly | Architecture Council |
| `2026-12-24 · DEC-02` | Per-part header limit | Fix `maxHeaderBytes` at `16_384` bytes | Keeps the header memory bound deterministic without adding a configurable option | Task directive |

### 19.1 Final decision record

- **Outcome:** `Pending`
- **Decision owner:** Maintainer
- **Date:** `Pending`
- **Conditions / follow-ups:** Maintainer approval before M-01.
- **ADR:** Not required yet (create ADR upon approval if needed).
- **Implementation authorisation / tracking:** Not started.

---

## 20. References

### Repository sources

- `packages/middleware/form-data/src/parser.ts` (`parseMultipart`, `streamToUint8Array`)
- `packages/middleware/form-data/src/scanner.ts` (`BoundaryScanner`)
- `packages/middleware/form-data/src/types.ts` (`FormDataOptions`, `StorageStrategy`)
- `packages/middleware/form-data/src/storage/memory.ts` (`MemoryStorage`)

### Related engineering records

- `docs/RFC/request-data/017-body-source-limit-propagation.md`
- `docs/RFC/request-data/047-lazy-body-parsing.md`
