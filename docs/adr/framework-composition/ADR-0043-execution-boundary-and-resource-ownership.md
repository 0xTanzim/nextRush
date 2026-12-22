# ADR-0043 — Execution boundary and resource ownership for off-thread work

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0043` |
| **Primary group** | `framework-composition` |
| **Secondary tags** | `runtime`, `lifecycle`, `compatibility`, `security` |
| **Decision status** | `Accepted` |
| **Implementation status** | `Partially implemented` (`RuntimeCapabilities` removal shipped in `54ecafc1`; future `@nextrush/workers` package `Deferred`) |
| **Decision date** | `2026-12-22` |
| **Last updated** | `2026-12-22` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Core, runtime, telemetry, and architecture reviews` |
| **Governing RFC** | `—` (foundation boundary lock; no public worker package or API ships in this change; future `@nextrush/workers` package requires its own RFC) |
| **OpenSpec change / capability** | `execution-boundary-adr-caps` (`framework-composition`, `runtime-capability-negotiation`, `public-surface-lock`) |
| **Affected capabilities / features** | `RuntimeCapabilities`, future off-thread task execution boundary |
| **Affected packages** | `@nextrush/types`, `@nextrush/runtime` (capability cleanup only; zero new runtime packages) |
| **Compatibility impact** | `Breaking` (`RuntimeCapabilities.workers` and `.sharedArrayBuffer` removed; zero runtime worker API added) |
| **Decision confidence** | `High` — zero internal callers remain after `telemetry-worker-surface-purge`, and all worker-thread failure modes are well-understood platform laws |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0012`, `ADR-0041`, `RFC-055` |

---

## Adoption progress

**Overall:** `[█████████████░░░░░░░]` **67% — 2 / 3 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| `ADR-0043` authored and registered in `docs/adr/INDEX.md` | Project maintainer | `docs/adr/INDEX.md`, `pnpm validate:doc-links` | ✅ Complete |
| Unreferenced `RuntimeCapabilities.workers` and `.sharedArrayBuffer` removed with zero speculative replacements | Project maintainer | `execution-boundary-adr-caps` (Node/Bun/Deno ESM smokes, Vitest, exports, bundle, `se-validator` PASS) | ✅ Complete |
| Future worker package implements every invariant in §8 before release | Future package owner | Deferred — awaiting first real consumer | ⬜ Deferred |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-22` | Project maintainer | Initial accepted boundary ADR (sequential ID `ADR-0043` after `ADR-0042`, reconciling the V3 blueprint `ADR-0046` placeholder) | Lock future off-thread execution invariants and remove ambiguous unused capability flags after `telemetry-worker-surface-purge` |

---

## 1. Executive Summary

**Situation:** Following removal of the broken `@nextrush/telemetry/worker` subsystem, `RuntimeCapabilities.workers` and `RuntimeCapabilities.sharedArrayBuffer` have zero production callers, and no durable record defines the contract for future CPU worker offloading.

**Decision:** We will remove `workers` and `sharedArrayBuffer` from `RuntimeCapabilities` now without adding speculative replacements, and lock the architecture boundary for any future off-thread worker package (`TaskEnvelopeV1`, canonical byte accounting, dual queue bounds, 1-in-flight-task-per-CPU-worker isolation, 3-layer cancellation, `AT-MOST-ONCE` crash semantics, and 4-stage shutdown ownership) in this ADR.

**Why this option:** Platform constraints (`structuredClone` exposing no byte length, `worker.terminate()` killing an entire worker isolate, `AbortSignal` being non-transferable, and per-thread `performance.now()` origins) require explicit design before shipping public APIs; ambiguous booleans do not capture COOP/COEP safety or termination isolation.

**Main cost / impact:** Removing `workers` and `sharedArrayBuffer` from `RuntimeCapabilities` is a major SemVer break on `@nextrush/types` and `@nextrush/runtime` (zero internal callers affected).

**Use this decision when:** Evaluating, designing, or implementing any future off-thread execution or worker-pool package inside NextRush.

**Do not use it when:** Handling ordinary async I/O (stays on the event loop / `waitUntil()`) or durable background workflows (belongs in an external queue/workflow system).

---

## 2. Context and Problem Statement

### 2.1 Current state

- `telemetry-worker-surface-purge` removed `packages/telemetry/src/worker/*`, `@nextrush/observe/worker`, `TransportOptions`, and `SelfTelemetrySnapshot.workerStats` after confirming the worker entry omitted sinks and crashed on built `dist/` bundles.
- `packages/types/src/runtime.ts` still declares `workers: boolean` and `sharedArrayBuffer: boolean`, populated in `packages/runtime/src/detection.ts`. A repository search across `packages/` (excluding `dist/` and `deploy-verification/`) confirms zero production callers remain.
- `packages/core/src/lifecycle.ts` enforces component-local Kahn DAG shutdown (`ADR-0012` / `lifecycle-shutdown-dag`) with cooperative `TeardownContext` (`signal`, `deadlineMs`, `remainingMs()`).

### 2.2 Trigger and problem

- **Trigger:** Foundation architecture audit (`D4`) and completion of `telemetry-worker-surface-purge`.
- **Problem:** Two unused, ambiguous capability booleans advertise unimplemented guarantees across Node, Bun, Deno, and `workerd`, while future worker proposals lack a written boundary covering payload accounting, termination blast radius, cancellation, trace propagation, crash semantics, and shutdown ownership.
- **Cost of the current state:** Misleading public types for framework consumers and risk of repeating silent drop/black-hole/sibling-kill defects when a real worker consumer is eventually built.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| `structuredClone` exposes no serialized byte length | Hard | Web HTML spec | Requires explicit deterministic byte-accounting rule for queue caps |
| `worker.terminate()` is worker-wide | Hard | Node `worker_threads` / Web Workers | Requires 1-in-flight-task-per-CPU-worker slot isolation |
| `AbortSignal` and `Context` cannot cross threads | Hard | Web structured clone rules | Requires relative `timeoutMs`, control messages, and SAB flags |
| `performance.now()` has per-thread `timeOrigin` | Hard | High-Res Time spec | Forbids sending raw monotonic timestamps across threads |
| Zero `node:*`/`Bun`/`Deno` in L1 core | Hard | `AGENTS.md` §4 | Core stays worker-agnostic; future pool ships as opt-in package |
| `workerd` worker-thread support unverified | Hard | Conformance matrix | Must report `workerd: UNMEASURED` until actually tested |

### 2.4 Existing contracts and expectations

- `RuntimeCapabilities` is owned by `@nextrush/types` and produced by `capabilitiesFor()` / `probeCapabilities()` in `@nextrush/runtime`.
- Application shutdown order is owned by `@nextrush/core`'s DAG teardown (`lifecycle-shutdown-dag`).
- `packages/middleware/compression/src/types.ts` defines an unrelated local `RuntimeCapabilities` type that is unaffected.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope

- **In scope:** Removing `RuntimeCapabilities.workers` and `.sharedArrayBuffer`; locking the future off-thread execution boundary (`TaskEnvelopeV1`, queue bounds, cancellation, trace context, crash semantics, shutdown ownership, runtime matrix).
- **Out of scope:** Building `@nextrush/workers`, changing `DeadlineScheduler` / `LoadShedder` / `waitUntil`, or modifying `@nextrush/otel` / `@nextrush/profiler`.
- **Primary owner:** `framework-composition` (contract types in `@nextrush/types`, capability matrix in `@nextrush/runtime`).
- **Affected audiences:** Framework maintainers, adapter authors, and future worker-package implementers.

### 3.2 Feature and capability list

| Feature / capability | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| `RuntimeCapabilities.workers` | Existing (0 prod callers) | Remove | `@nextrush/types`, `@nextrush/runtime` | Repository grep in `packages/` |
| `RuntimeCapabilities.sharedArrayBuffer` | Existing (0 prod callers) | Remove | `@nextrush/types`, `@nextrush/runtime` | Repository grep in `packages/` |
| Future worker execution boundary | Planned (no code) | Lock in `ADR-0043` | `framework-composition` | §8 of this ADR |
| `DeadlineScheduler` / `LoadShedder` / `waitUntil` | Existing | Preserve | `@nextrush/runtime` | Unaffected HTTP primitives |

### 3.3 Explicitly unaffected areas

- `@nextrush/otel` (`OtelSinkOptions.transport`, `createOtlpHttpTransport`) — live HTTP OTLP exporter.
- `@nextrush/profiler` (`parseSmapsRollup`, CPU/heap capture) — live profiling contract.
- `@nextrush/middleware/compression` local `RuntimeCapabilities` — distinct internal type.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)

1. **Zero misleading public surface** — remove dead/ambiguous capability booleans rather than hinting at unsupported worker guarantees.
2. **Bounded memory and blast radius** — prevent unbounded queues and sibling-task termination when off-thread CPU execution ships later.
3. **Runtime honesty** — distinguish verified runtimes from `UNMEASURED` targets (`workerd`).
4. **Clean ownership** — separate event-loop async I/O, CPU workers, durable external queues, and Core lifecycle teardown.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | Remove `workers` and `sharedArrayBuffer` with zero speculative replacements | Must | Blueprint `D4` | `packages/runtime/src/__tests__/public-surface.test.ts` + raw typecheck |
| `REQ-02` | Lock 3-class workload taxonomy (Async I/O, CPU Worker, Durable External) | Must | Blueprint Phase 4 | §8.3 of this ADR |
| `REQ-03` | Lock `TaskEnvelopeV1` canonical byte accounting, cycle check, and `transfer` rules | Must | Blueprint Phase 4 | §8.3 of this ADR (future package tests) |
| `REQ-04` | Mandate 1-in-flight-task-per-CPU-worker slot and 3-layer cancellation | Must | Blueprint Phase 4 | §8.3 of this ADR (future package tests) |
| `REQ-05` | Lock `AT-MOST-ONCE` crash semantics and 4-stage shutdown ownership | Must | Blueprint Phase 4 | §8.3 of this ADR (future package tests) |

### 4.3 Hard constraints and guardrails

- **Must preserve:** All 16 remaining `RuntimeCapabilities` flags across all 8 runtimes; L1 runtime independence.
- **Must not introduce:** Speculative worker capability booleans, worker-pool dependencies in `@nextrush/core`, or cross-thread `Context` serialization.
- **Allowed trade-offs:** Deferring off-thread worker implementation until a real consumer requires it.
- **Non-negotiable gates:** Correctness, memory bounds, crash determinism, and honest runtime labels.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | Zero production callers read `RuntimeCapabilities.workers` or `.sharedArrayBuffer` | Observed | Grep across `packages/` (excl. `dist/`, `deploy-verification/`) | High — covers workspace packages; out-of-repo consumers not scanned |
| `E-02` | `ADR-0042` is the highest existing ADR in the repository | Observed | `docs/adr/INDEX.md`, `find docs/adr -name "ADR-*"` | High — verified directly before reserving `ADR-0043` |
| `E-03` | `structuredClone` exposes no serialized byte length | Specified | HTML Living Standard | High |
| `E-04` | `worker.terminate()` terminates the entire worker thread | Specified | Node.js / Bun / Deno Worker APIs | High |
| `E-05` | Cloudflare Workers (`workerd`) worker-thread execution support | Unknown | Not measured | Marked `UNMEASURED` |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| No external plugin requires `RuntimeCapabilities.workers` on the next major | Internal packages have 0 callers; feature was tied to removed telemetry worker | SemVer major release notes + issue tracker | Consumer migration report |
| Future CPU worker workloads are finite and non-durable | Durable jobs belong in external queues with persistent retry | Consumer RFC review | Request for persistent job execution |

### 5.2 Evidence gaps

- Cloudflare Workers (`workerd`) worker-thread and `SharedArrayBuffer` behavior — owner: runtime maintainers; decision impact: kept explicitly `UNMEASURED` rather than claiming parity.

---

## 6. Options Considered

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| Remove booleans + lock `ADR-0043` | Delete dead `workers`/`sharedArrayBuffer` now; write durable contract for future `@nextrush/workers` | Chosen | Zero dead surface; prevents unsafe future design | Major SemVer break on `@nextrush/types` & `@nextrush/runtime` |
| Keep booleans as unused stubs | Retain `workers` and `sharedArrayBuffer` until a worker package ships | Rejected | Avoids type break today | Leaves ambiguous, unconsumed booleans contradicting zero-legacy policy |
| Build `@nextrush/workers` immediately | Ship full worker pool in this foundation sprint | Rejected | Immediate API | Expands scope far beyond foundation hardening with no shipping consumer |

### 6.1 Options not evaluated in depth

- **Do nothing (keep `workers` / `sharedArrayBuffer` without ADR)** — Rejected because both booleans are unreferenced and provide no actionable isolation contract.

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Decision driver | Priority | Chosen (`ADR-0043` + purge) | Keep stubs | Build pool now |
| --- | --- | --- | --- | --- |
| Zero misleading public surface | Must | Strong — 0 dead flags (`E-01`) | Weak — keeps 2 dead flags | Adequate — only if real consumer exists |
| Bounded memory & blast radius | Must | Strong — locked invariants | Unknown — unspecified | Adequate — high upfront complexity |
| Runtime honesty | Must | Strong — `workerd: UNMEASURED` | Weak — `workers: true` is ambiguous | Unknown — `workerd` unverified |
| Clean ownership | High | Strong — Core stays worker-free | Adequate | Weak — premature coupling |

### 7.2 Quantitative comparison (when useful)

Not applicable — no runtime worker pool is implemented in this change; removing two boolean properties slightly shrinks the static `RuntimeCapabilities` object.

### 7.3 Why the selected option wins

It eliminates dead, ambiguous public APIs immediately while preserving every hard invariant needed to build a safe `@nextrush/workers` package later under its own RFC.

---

## 8. Decision and Rationale

### 8.1 Decision statement

**We will remove `RuntimeCapabilities.workers` and `RuntimeCapabilities.sharedArrayBuffer` with zero speculative replacements, and govern any future off-thread execution package under the `TaskEnvelopeV1`, isolation, cancellation, crash, and shutdown contracts defined in §8.3.**

### 8.2 Rationale

- **Primary reason:** Zero production callers remain after `telemetry-worker-surface-purge` (`E-01`), and platform laws (`E-03`, `E-04`) demand explicit accounting and termination isolation before exposing worker APIs.
- **Why it fits the drivers:** Eliminates misleading booleans now and locks failure-mode boundaries before code is written.
- **Why the main alternative lost:** Keeping stubs violates the zero-legacy standard and gives consumers false confidence about worker safety.

### 8.3 Contract of the decision

| Area | Required outcome | Explicit boundary / exception |
| --- | --- | --- |
| **3-class workload taxonomy** | Class 1: Async I/O (event loop / `waitUntil`); Class 2: bounded CPU work (isolated worker slot); Class 3: durable external execution (out-of-process queue/workflow) | Durable retries/persistence MUST NOT run inside HTTP worker threads |
| **`TaskEnvelopeV1` & serialization** | `structured-clone` default + `json` portable subset; `1 MiB` default / `16 MiB` hard cap; relative `timeoutMs` only (never cross-thread `performance.now()`) | Functions, symbols, streams, `AbortSignal`, and `Context` MUST fail fast with `NR_TASK_UNSERIALIZABLE_PAYLOAD` |
| **Canonical byte accounting** | Deterministic conservative upper-bound estimator (not `structuredClone` byte length): `string` = `str.length * 3` bytes (worst-case UTF-8 per UTF-16 code unit); `boolean`/`undefined`/`null` = `4 B`; `number`/`bigint` = `8 B` (or `Math.ceil(bits / 8) + 8 B` for arbitrary-precision `bigint`); `Date` = `8 B`; `ArrayBuffer` = `byteLength`; `ArrayBufferView` (`TypedArray`/`DataView`) = `view.byteLength` (when transferred in `transfer`, **counts the full underlying `view.buffer.byteLength`** because transfer detaches the entire backing buffer); detached buffers (`byteLength === 0` after detach or `detached === true`) fail fast with `NR_TASK_UNSERIALIZABLE_PAYLOAD`; `Array` / `PlainObject` / `Map` / `Set` = `16 B` container framing + own enumerable keys (`key.length * 3`) + recursive values. Cycle detection tracks the **active ancestor stack** (rejects cycles, allows non-cyclic shared DAG references). | Repeated non-cyclic references are counted once per visited reference unless deduplicated by a documented wire codec; queue caps remain strict conservative budgets |
| **Dual queue bounds** | Enforce both `maxQueueLength` and `maxQueueBytes`; fail fast with `NR_TASK_QUEUE_FULL` when either saturates | Silent dropping without error or counter is forbidden for task APIs |
| **Worker slot isolation & 3-layer cancel** | Mandate **1 in-flight task per CPU worker slot** so `worker.terminate()` never kills sibling tasks. Cancel layers: (1) control-plane message, (2) optional SAB `Int32Array` `Atomics.store`/`Atomics.load` cooperative flag for tight CPU loops, (3) last-resort worker-wide `terminate()` | Any future multiplexed worker MUST fail all co-resident in-flight tasks with `NR_TASK_WORKER_TERMINATED` and `executionState: 'indeterminate'` |
| **Minimal `TaskTraceContext`** | Propagate `traceparent` and `tracestate` only | Zero baggage, PII, or `Context` |
| **Crash semantics** | `AT-MOST-ONCE` execution: worker crash returns `NR_TASK_WORKER_CRASHED` with `executionState: 'indeterminate'` | Framework MUST NOT auto-retry crashed tasks; callers own idempotent retry |
| **4-stage shutdown ownership** | `stop admission -> drain -> flush -> dispose`: Core lifecycle DAG (`ADR-0012`) invokes extension teardown with `TeardownContext` (`ctx.remainingMs()` is `Infinity` when no timeout is configured — callers MUST guard `Number.isFinite(ms)` before passing to `setTimeout`); owning worker extension stops admission first, drains active slots within finite budget, flushes pending results, and disposes/terminates workers | Must never stall unrelated extension chains; note `lifecycle.ts` always blocks dependents on **timeout** (rejections default to `'release-dependents'`) |
| **Runtime matrix** | Node, Bun, Deno must each pass conformance when a worker package ships; Cloudflare Workers / `workerd` is explicitly **`UNMEASURED`** | No universal runtime-parity claim without real conformance output |

### 8.4 Non-decisions

- Concrete `@nextrush/workers` public API shape, package name, and pool autoscaling — deferred to a future RFC when the first real consumer appears.

---

## 9. Architecture and System Impact

### 9.1 Before

`RuntimeCapabilities` exposed unconsumed `workers` and `sharedArrayBuffer` booleans alongside 16 active capability flags, with no written boundary for off-thread task execution.

### 9.2 After

```mermaid
flowchart LR
  IO["Class 1: Async I/O<br/>(event loop / waitUntil)"] --> Core["@nextrush/core<br/>(worker-agnostic, DAG shutdown)"]
  CPU["Class 2: Bounded CPU<br/>(future @nextrush/workers,<br/>1 task/slot, TaskEnvelopeV1)"] -. "opt-in extension" .-> Core
  EXT["Class 3: Durable Jobs<br/>(external queue / workflow)"] -. "out-of-process" .-> Core
```

### 9.3 Boundaries and ownership

| Component / package | Responsibility after decision | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `@nextrush/types` | Pure 16-flag `RuntimeCapabilities` interface | None (types only) | Runtime APIs / workers | Core team |
| `@nextrush/runtime` | `capabilitiesFor()` / `probeCapabilities()` (16 flags, contiguous bitmask `1..64`) | `@nextrush/types` | Worker pools | Runtime team |
| Future `@nextrush/workers` | Opt-in Class 2 CPU pool enforcing §8.3 | `@nextrush/types`, `@nextrush/errors` | Core internals | Deferred |

### 9.4 Interfaces, state and data flow

- `buildCaps()` drops the `workers` parameter and `sharedArrayBuffer` bit `1`, compacting bits to `1..64` (`diagnosticsChannel` through `highResMonotonicClock`).
- Exact 16 keys: `cryptoSubtle`, `denoMemory`, `diagnosticsChannel`, `eventLoopDelay`, `fetch`, `fileSystem`, `highResMonotonicClock`, `http2`, `jscProfiler`, `nativeOtelEnv`, `nodeStreams`, `rawRequestTarget`, `secureServing`, `v8Profiler`, `webSocket`, `webStreams`.

### 9.5 Architecture invariants

- **Preserved:** Capability negotiation replaces runtime-identity branching; Core remains worker-free and L1 portable.
- **Changed:** `RuntimeCapabilities` drops from 18 flags to 16 flags (`workers` and `sharedArrayBuffer` removed).
- **Introduced:** Future worker packages MUST satisfy §8.3 before release.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice

- **Selected approach:** Compact 7-bit mask (`1..64`) inside `buildCaps()` and static object literal creation.
- **Expected time complexity:** `O(1)`.
- **Expected space complexity:** `O(1)` (2 fewer boolean fields per `RuntimeCapabilities` instance).
- **Input/workload shape:** Startup / infrequent capability query (never called per HTTP request on hot path).
- **Why it fits:** Zero overhead and no bit holes.

### 10.2 Runtime and hardware considerations

| Dimension | Relevant conditions | Expected effect | Evidence / uncertainty |
| --- | --- | --- | --- |
| Runtime / engine | Node, Bun, Deno, `workerd` | All 16 remaining flags preserve exact pre-change values | Verified by matrix test on Node/Bun/Deno; `workerd`: `UNMEASURED` |
| CPU / execution | Future Class 2 workers only | 1-task-per-slot isolates `terminate()` blast radius | Specified in §8.3 |
| Memory / allocation | Future `TaskEnvelopeV1` queues | Dual length + byte caps prevent OOM | Specified in §8.3 |
| Concurrency | Future SAB cancel flag | `Atomics.store`/`Atomics.load` on `Int32Array` | Specified in §8.3 |
| Input bounds | Future task payloads | `1 MiB` default / `16 MiB` hard cap + `WeakSet` cycle check | Specified in §8.3 |

### 10.3 Benchmark and profiling evidence

Not applicable — no runtime worker pool ships in this change, and removing two unused booleans does not touch HTTP request dispatch.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Impact | Compatibility classification | Evidence |
| --- | --- | --- | --- | --- |
| `RuntimeCapabilities` (`@nextrush/types`) | 18 boolean flags | Remove `workers`, `sharedArrayBuffer` | Breaking (major) | `packages/types/src/runtime.ts` |
| `capabilitiesFor()` / `probeCapabilities()` | Returns 18 flags | Returns 16 flags | Breaking (major) | `packages/runtime/src/detection.ts` |
| Internal workspace packages | 0 prod callers | None | None | Repository grep (`E-01`) |
| External runtimes | Node/Bun/Deno | Exact values preserved for remaining 16 flags | None | `capability-negotiation.test.ts` |

### 11.2 Legacy and deprecated paths

| Legacy surface | Current status | Consumer / usage evidence | Decision | Removal gate |
| --- | --- | --- | --- | --- |
| `RuntimeCapabilities.workers` | Legacy / unreferenced | 0 prod callers (`E-01`) | Remove immediately | Approved blueprint `D4` (major release) |
| `RuntimeCapabilities.sharedArrayBuffer` | Legacy / unreferenced | 0 prod callers (`E-01`) | Remove immediately | Approved blueprint `D4` (major release) |

### 11.3 Migration plan

| From | To | Required action | Owner | Verification |
| --- | --- | --- | --- | --- |
| `caps.workers` / `caps.sharedArrayBuffer` | Feature-check in opt-in runtime packages or wait for future `@nextrush/workers` | Remove references to removed fields | Consumer | Typecheck catches removed property access |

### 11.4 Versioning and mixed-version behaviour

- **SemVer / release impact:** Major breaking change for `@nextrush/types` and `@nextrush/runtime` (covered by blueprint `D0`/`D4`).
- **Old consumer with new provider:** Compile-time TS error if referencing `workers`/`sharedArrayBuffer`; `undefined` at runtime.
- **New consumer with old provider:** Extra ignored keys; unaffected.
- **Mixed-version deployment / data migration / deprecation period:** Not applicable — no persisted schema or deprecation shim (zero-legacy policy).

### 11.5 Upgrade, downgrade and rollback compatibility

Reverting the commit cleanly restores both boolean fields; no persisted state or data migration is involved.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences

- Eliminates two ambiguous, unconsumed capability flags from the public API.
- Locks concrete safety invariants (`TaskEnvelopeV1`, canonical byte accounting, 1-task-per-slot isolation, `AT-MOST-ONCE`) before any future worker package is designed.

### Negative consequences / costs accepted

- Major SemVer break on `@nextrush/types` and `@nextrush/runtime`.
- Deferring `@nextrush/workers` means CPU-bound tasks remain user-managed until a real consumer justifies building it.

### Neutral consequences

- `buildCaps()` internal mask shifts to contiguous bits `1..64` (internal implementation detail; external boolean values unchanged).

### Follow-up work created

- Sweep stale `workers` / `sharedArrayBuffer` mentions from `apps/website/content/docs/reference/(core-routing)/runtime.mdx`, `types.mdx`, and `RFC-055` — owner: Change #5 (`foundation-legacy-gate-release`).

### Technical debt accepted

Not applicable — this change removes dead surface and records future constraints without creating debt.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| `buildCaps()` bit-shift bug | Removing bit `1` shifts subsequent flags | Low | High | `capability-negotiation.test.ts` matrix across all 8 runtimes | Explicit 8-runtime × 16-flag assertions | Runtime team |
| Out-of-repo consumer reads `caps.workers` | Upgrade across major version | Low | Med | TypeScript compile error | Major SemVer notes; revertible | Release owner |
| Future worker ignores §8.3 | Ad-hoc pool ships without RFC | Low | High | Architecture review + ADR gate | Require RFC referencing `ADR-0043` | Core team |

### 13.1 Failure behaviour

- **Partial failure / timeout / cancellation / retry / resource exhaustion / data corruption:** Defined explicitly for future worker packages in §8.3 (`NR_TASK_UNSERIALIZABLE_PAYLOAD`, `NR_TASK_QUEUE_FULL`, `NR_TASK_WORKER_TERMINATED`, `NR_TASK_WORKER_CRASHED`, `executionState: 'indeterminate'`, `AT-MOST-ONCE`).

### 13.2 Residual risk

Out-of-repo consumers referencing `workers` or `sharedArrayBuffer` must update on major upgrade; `workerd` worker-thread behavior remains `UNMEASURED`.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| Cross-thread trace context | Baggage/PII or `Context` leaked to worker | `TaskTraceContext` restricted to `traceparent` + `tracestate` only | §8.3 contract | Future implementation must enforce |
| Task payload serialization | Unbounded payload OOM or circular-ref DoS | `1 MiB`/`16 MiB` caps, byte estimator, `WeakSet` cycle check | §8.3 contract | Future implementation must enforce |
| Queue saturation | Memory exhaustion from stalled workers | Dual `maxQueueLength` + `maxQueueBytes` | §8.3 contract | Future implementation must enforce |

- **Sensitive data:** Zero baggage/PII allowed in `TaskTraceContext`.
- **Trust assumptions:** Caller buffers in `transfer` detach at enqueue.
- **Least privilege:** Workers receive explicit envelopes only, never `Context` or app handles.
- **Supply-chain / dependency impact:** Zero new dependencies.

---

## 15. Observability and Operational Readiness

Not applicable — no runtime worker pool or background service ships in this change. Future `@nextrush/workers` implementations must expose queue depth, queue bytes, slot utilization, cancel/timeout counts, and crash counts with bounded labels.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Premature abstraction / speculative generality | Yes | Avoided | No speculative worker capability APIs or pool added | Deleted dead flags; deferred code |
| Unbounded cache, queue, buffer or resource | Yes | Avoided | Future queues require dual count + byte bounds | §8.3 |
| Unnecessary allocation, copying or conversion | Yes | Avoided | Explicit `transfer` list; smaller `RuntimeCapabilities` | §8.3 & §10.1 |
| Hidden side effects / unclear ownership | Yes | Avoided | 4-stage shutdown split cleanly between Core DAG and extensions | §8.3 |
| Runtime-specific leakage / portability trap | Yes | Avoided | `workerd` explicitly labeled `UNMEASURED` | §8.3 |
| Unobservable failure / unsafe retry | Yes | Avoided | `AT-MOST-ONCE` + explicit error codes (`indeterminate`) | §8.3 |

### 16.1 Accepted design smells or compromises

Not applicable — no compromises were required beyond deferring worker implementation until a real consumer exists.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-01` | Unit + type tests + `validate:doc-links` | 16 exact keys; `workers`/`sharedArrayBuffer` absent across all 8 runtimes incl. `'unknown'` probing; TS rejects access | `54ecafc1` · `packages/runtime/src/__tests__/{detection,capability-negotiation,public-surface}.test.ts` | ✅ Complete |
| `REQ-02..05` | ADR review + future `@nextrush/workers` RFC | All §8.3 invariants locked in `ADR-0043` | This ADR + `docs/adr/INDEX.md` | ✅ Locked |

### 17.2 Required regression and compatibility guards

- Exact 16-key `Object.keys(capabilitiesFor('node')).sort()` lock in `packages/runtime/src/__tests__/public-surface.test.ts`.
- Complete 8-runtime matrix check in `packages/runtime/src/__tests__/capability-negotiation.test.ts`.
- `unknown` probing test setting `globalThis.Worker` and `globalThis.SharedArrayBuffer` and asserting neither key is emitted.

### 17.3 Adoption / completion criteria

1. `ADR-0043` authored and registered in `docs/adr/INDEX.md` (`pnpm validate:doc-links` exit `0`).
2. `RuntimeCapabilities.workers` and `.sharedArrayBuffer` removed from `@nextrush/types` and `@nextrush/runtime` with all builds, raw typechecks, tests, and cross-runtime smokes passing.
3. Future worker package RFC explicitly implements every §8.3 invariant before shipping.
