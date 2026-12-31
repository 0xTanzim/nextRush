# RFC-065: `@nextrush/schedule` — Portable Cron and Occurrence Engine

| Field | Value |
|---|---|
| **RFC ID** | `RFC-065` |
| **Template version** | `vNext` |
| **Document version** | `v1.0` |
| **Status** | `Approved` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-31` |
| **Last updated** | `2026-12-31` |
| **Author(s)** | `Framework engineering` |
| **Proposal owner** | `Project maintainer` |
| **Decision owner** | `Project maintainer` |
| **Reviewers** | `Core, runtime adapter, AX, and security reviewers` |
| **Group** | `class-runtime` |
| **Affected packages** | `@nextrush/schedule` (new), `@nextrush/types`, `@nextrush/core`, `@nextrush/ax`, `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno` |
| **Change type** | `Architecture`, `Public API`, `Runtime` |
| **Compatibility impact** | `Non-breaking` |
| **Implementation status** | `In progress` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | [ADR-0051](../../adr/class-runtime/ADR-0051-composable-occurrence-engine-and-onserve-activation.md), [ADR-0043](../../adr/framework-composition/ADR-0043-execution-boundary-and-resource-ownership.md), [ADR-0012](../../adr/class-runtime/ADR-0012-bounded-teardown-lifecycle.md), [RFC-005](005-plugin-system.md), [RFC-007](007-class-consolidation.md), [RFC-022](022-bounded-teardown-lifecycle.md), [RFC-057](../framework-composition/057-ax-first-platform.md), [RFC-063](../framework-composition/063-decoupled-auth-and-class-guard-parity.md) |

**Profile rationale:** `High-impact` because this adds a public package and a wire envelope, extends the `Extension` lifecycle across three server adapters, and governs background work whose failures are silent skips, duplicate side effects, or cross-tenant leakage.

---

## Progress Tracker

**Work progress:** `[░░░░░░░░░░░░░░░░░░░░]` **0%** — **0 / 4** applicable milestones complete  
**RFC status:** `Approved` · **Implementation:** `In progress` · **Updated:** `2026-12-31`  
**Current focus:** `M-01`, `M-02`, `M-03` in parallel  
**Blockers:** `None`

---

## 0. Revision History

- **v1.0 — `2026-12-31`**: Initial approved proposal.  
  **Why:** Gap-checklist item `T046` calls for a first-party scheduler. The maintainer directed that NextRush compose with existing brokers such as BullMQ and SQS, and approved the resulting design, its core and AX prerequisites, and its safety defaults.

---

## 1. Summary (TL;DR)

NextRush has no first-party way to run scheduled work, so applications wire up a cron library by hand and own calendar math, daylight saving time (DST), lifecycle, and deduplication themselves. This RFC adds `@nextrush/schedule`, an opt-in L3 package at `packages/extensions/schedule` that decides when a named job is due and gives each occurrence a stable, broker-safe identity. The package runs jobs inline from one in-process timer, or hands occurrences to external infrastructure through three small seams: `claim`, `dispatch`, and `execute`. Two prerequisites make this safe: an optional `Extension.onServe?()` hook that starts background work only after a long-lived server is listening, and a generic sweep in `@nextrush/ax` that reads extension diagnostics before boot. The main cost is that durability, retries, and scale require an external broker, and inline execution stays at-most-once per process.

**At a glance**

- **Problem:** Scheduled work in NextRush apps has no shared calendar, identity, lifecycle, or tenancy contract, and the only existing lifecycle hook also runs during inspection and cold starts.
- **Proposal:** Ship a deterministic occurrence engine with one capped timer and three composition seams, plus `Extension.onServe?()` and extension-aware AX collection.
- **Expected outcome:** The same job definitions run on a single server with no infrastructure and on BullMQ, SQS, Cloudflare Queues, or pg-boss by adding a few lines of glue.
- **Main cost / constraint:** The framework owns no durable state. Production durability and retries come from the chosen broker.
- **Compatibility posture:** `Preserve existing behaviour`

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| `Job` | A named, statically registered unit of scheduled work with a `When` expression and a handler. | No |
| `Occurrence` | One scheduled firing of a job, represented as a versioned JSON envelope with a deterministic `id`. | No |
| `Slot` | The identity component of an occurrence: local wall time for fixed jobs, a UTC instant for interval jobs. | No |
| `fixed` / `interval` | Classification of a cron expression that selects its DST policy and slot format (§8.1.3). | No |
| `Gap` / `Fold` | Local times that do not exist when clocks move forward, and local times that occur twice when clocks move back. | No |
| `Heartbeat` | A periodic external signal, such as a one-minute platform cron, that calls `tick()`. | No |
| `Seam` | A function-shaped integration point between the engine and external infrastructure. | No |
| `onServe` | Lifecycle point reached once a long-lived server adapter is listening. | No — new term, distinct from `ready()` and `app.start()` |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Request:** Approve `@nextrush/schedule` as a composable occurrence engine, the `Extension.onServe?()` hook, the extension provider sweep in `@nextrush/ax`, the revision of `T046`, and the three safety defaults in §19.
- **Proposed direction:** Introduce an opt-in package and extend the extension lifecycle additively.
- **Breaking change:** `No`
- **Migration required:** `No`
- **Expected blast radius:** `Medium` — see §5.
- **Conditions for approval:** No built-in broker features; no `node:*` or vendor SDK in the package; `onServe` never fires outside a listening long-lived server; unchanged `modelHash` for apps without extension providers.

### 2.2 Decision outcome

- **Outcome:** `Approved`
- **Decision owner:** `Project maintainer`
- **Decision date:** `2026-12-31`
- **Rationale and conditions:** The maintainer approved the design and the conditions above. Durable decisions are recorded in [ADR-0051](../../adr/class-runtime/ADR-0051-composable-occurrence-engine-and-onserve-activation.md) and §19.

---

## 2a. Decision Drivers

Priority (highest first):

1. **Predictable firing** — a job must not run twice, vanish, or run in the wrong process because of implicit defaults, DST, or lifecycle side effects.
2. **Composition over duplication** — [ADR-0043](../../adr/framework-composition/ADR-0043-execution-boundary-and-resource-ownership.md) assigns durable background work to external queue and workflow systems.
3. **Runtime portability** — one implementation must work on Node, Bun, Deno, Workers, and Lambda without runtime-specific imports.
4. **Zero lock-in** — moving between brokers changes glue code only.
5. **Small, inspectable surface** — few options, machine-readable errors, and deterministic diagnostics for developers and agents.
6. **Bounded resources** — parsing, search, timers, caches, and shutdown all have fixed limits.

---

## 3. Problem & Motivation

### 3.1 Current state

Observed at commit `0f93938b` (`nextrush@5.0.0-beta.3`):

- `packages/extensions/` contains only `events` and `websocket`. No scheduler package exists.
- `Extension` in `packages/types/src/extension.ts` offers `setup(ctx)` and `destroy?(ctx)`. `app.extend()` queues an extension and `app.ready()` runs `setup()`.
- `app.ready()` is not specific to serving. `ensureCompiled()` in `packages/dev/src/commands/app-ax.ts` calls it for `inspect --ir`, and `createBootGate()` in `packages/runtime/src/boot-gate.ts` calls it on the first request. The edge adapter and the universal runner also set `markRunning: true`, which calls `app.start()`.
- `serve()` in the Node, Bun, and Deno adapters returns early through `getActiveAxCapture()` when AX tooling is capturing the app.
- `ApplicationLedgerSnapshot` exposes `middleware` and `mounts` only. `@nextrush/ax` collects `[DOCTOR_PROVIDER]` checks from the app, router, mounts, and container.
- `T046` in `docs/audits/03-gap-checklist.md` described a `@nextrush/cron` package that starts on `ready()`.

### 3.2 Problems

1. **PROB-01 — No shared scheduling contract.** Each application chooses its own cron dialect, time zone default, DST behaviour, and overlap handling (`E-01`, `E-02`).
2. **PROB-02 — No safe activation point.** A timer started in `setup()` would also start inside `inspect --ir` and on fetch cold starts. Calling a manual start after `await serve()` has the same flaw, because the AX capture stub resolves inside the CLI (`E-03`, `E-04`, `E-05`).
3. **PROB-03 — Broker-specific identity and glue.** Moving from one process to a fleet requires stable IDs and deduplication that each broker constrains differently (`E-10`).
4. **PROB-04 — Extensions are invisible to AX.** Diagnostics attached to an extension are never collected, and registered extensions cannot be read before boot (`E-06`).
5. **PROB-05 — Shutdown coupling.** A teardown unit that exceeds the shared deadline blocks the units that depend on it, so an unbounded drain can prevent a database pool from closing (`E-07`).
6. **PROB-06 — Background tenancy.** Scheduled work runs outside a request, so tenant state resolved by HTTP middleware is absent or stale (`E-09`).

### 3.3 Why now

`T046` has been open since the original gap audit. The maintainer commissioned this design on `2026-12-31`, alongside the pre-auth tenancy work that gives background jobs a shared tenant slot. Adding `onServe` during the `5.0.0-beta` line settles the lifecycle contract before general availability.

### 3.4 Evidence register

| ID | Claim / observation | Class | Source / reference | Verification state |
|---|---|---|---|---|
| E-01 | No scheduler package exists in the workspace. | `Observed` | `packages/extensions/` listing at `0f93938b` | `Verified` |
| E-02 | `T046` asked for `@nextrush/cron` starting on `ready()`; `T045` asks for a first-party queue. | `Observed` | `docs/audits/03-gap-checklist.md` before this revision | `Verified` |
| E-03 | `Extension` has only `setup` and `destroy?`; `setup` runs at `ready()`. | `Observed` | `packages/types/src/extension.ts#Extension`, `packages/core/src/application.ts` | `Verified` |
| E-04 | `inspect --ir` calls `ready()`; fetch boot gates call `ready()` and `app.start()`. | `Observed` | `packages/dev/src/commands/app-ax.ts#ensureCompiled`, `packages/runtime/src/boot-gate.ts`, `packages/adapters/edge/src/adapter.ts`, `packages/runtime/src/universal-runner.ts` | `Verified` |
| E-05 | Server adapters return an AX capture stub before listening. | `Observed` | `getActiveAxCapture` in `packages/adapters/node/src/adapter.ts` and its Bun and Deno counterparts | `Verified` |
| E-06 | AX does not collect extension providers; the ledger omits extensions. | `Observed` | `packages/ax/src/model.ts#collectDoctorProviderChecks`, `packages/core/src/application.ts#ApplicationLedgerSnapshot` | `Verified` |
| E-07 | Teardown timeouts block dependents; `remainingMs()` is `Infinity` without a timeout. | `Observed` | `packages/core/src/lifecycle.ts#createUnboundedTeardownContext`, `CloseOptions.onUnitRejection` | `Verified` |
| E-08 | Durable background workflows belong in external queue systems; framework-run tasks are at-most-once without auto-retry. | `Observed` | ADR-0043 §1 and §8.3 | `Verified` |
| E-09 | `TENANT_CONTEXT_KEY` and the L1 `Tenant` type are being added by concurrent work and are absent at `0f93938b`. | `Observed` | Uncommitted `feat/nextrush-tenancy` worktree, RFC-063 v2.2 §17 | `Pending` — not merged |
| E-10 | Broker ID, deduplication, and DST constraints summarised in §4.3. | `Inferred` | Design research of `2026-12-31`; sources listed in §20 | `Pending` — not re-fetched while writing |
| E-11 | `@Cron` belongs in `@nextrush/class`; the scheduler engine stays independent. | `Observed` | RFC-007 §2 | `Verified` |
| E-12 | Core stores the observe handle at `app.capabilities[OBSERVE_HANDLE_KEY]`; the handle exposes `runBackground(name, fn)`. | `Observed` | `packages/core/src/application.ts`, `packages/observe/src/observe-handle.ts#runBackground` | `Verified` |
| E-13 | Signal-driven shutdown is opt-in through `gracefulShutdown`. | `Observed` | `packages/runtime/src/graceful-shutdown.ts#wireGracefulShutdown` | `Verified` |

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

| ID | Goal / requirement | Priority | Acceptance condition |
|---|---|---|---|
| REQ-01 | Portable, dependency-light L3 package | `Must` | No `node:*`, `process`, `Buffer`, `Bun`, or `Deno` in source; runtime dependencies limited to L1 leaves; no vendor SDK. |
| REQ-02 | Bounded, unambiguous calendar | `Must` | Five-field cron, `{ everyMs }`, and `'external'` work; ambiguous day fields, impossible dates, and unsupported syntax fail at registration with a coded error. |
| REQ-03 | Deterministic DST behaviour | `Must` | Fixed and interval jobs follow the table in §8.1.3 for every DST fixture. |
| REQ-04 | Stable, broker-safe identity | `Must` | `Occurrence.id` matches `nr_<job>_<32 hex>`, is at most 80 characters, and is identical for identical inputs on every runtime. |
| REQ-05 | Composition through `claim`, `dispatch`, `execute` | `Must` | A dispatch and execute round trip runs the handler once per delivery; `claim` errors fail closed; `execute` rethrows. |
| REQ-06 | One pipeline for every entry point | `Must` | Timer, `tick()`, and `trigger()` produce the same occurrence and apply the same guards. |
| REQ-07 | Activation only on a serving process | `Must` | `onServe` runs once per lifecycle epoch after `serve()` listens, and zero times for `ready()`, AX tooling, and fetch handlers. |
| REQ-08 | Safe timer and bounded drain | `Must` | No sleep exceeds 60 s; `destroy()` returns before core's deadline. |
| REQ-09 | Fresh, isolated tenant binding | `Must` | Each run re-resolves its tenant, skips inactive tenants, rejects mismatches, and inherits no ambient tenant. |
| REQ-10 | Inspectable before boot | `Must` | `inspect()`, `explain()`, and doctor checks work without starting a timer; apps without extension providers keep an identical `modelHash`. |
| REQ-11 | Optional tracing | `Should` | Runs are wrapped in `runBackground` when an observe handle is attached and behave identically without one. |
| REQ-12 | Deterministic testing | `Should` | `@nextrush/schedule/testing` advances time without real timers. |

### 4.2 Non-goals

- **OUT-01 — Built-in retries, backoff, and dead-letter queues:** these need durable state and belong to the broker.
- **OUT-02 — A first-party broker or store:** no persistence, priority queues, rate limiting, workflows, or run history.
- **OUT-03 — Distributed consensus:** no Redlock, leader election, lease renewal, or fencing-token service.
- **OUT-04 — Vendor adapters and reconcilers:** the package never creates or deletes schedules in a vendor API. Recipes cover integration.
- **OUT-05 — Extended calendars:** no seconds or year fields, Quartz `?`, `L`, `W`, `#`, RRULE, natural language, or holiday calendars.
- **OUT-06 — Auto-mounted HTTP routes:** applications expose and authenticate their own trigger routes.
- **OUT-07 — `@Cron` decorator:** deferred to `@nextrush/class`, per [RFC-007](007-class-consolidation.md) §2.
- **OUT-08 — Dynamic job registry, payload envelopes, and policy sprawl:** per-user schedules live in application storage; handlers load their own data; there is no `missed: 'all'`, queued overlap, or per-job DST strategy.
- **OUT-09 — Bundled time zone data, a `Temporal` polyfill, and geo-IP lookup.**

### 4.3 Constraints

- **Technical:** Downward-only dependencies and `workspace:^` ranges ([ADR-0050](../../adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md)); errors extend `NextRushError`; canonical symbols come from `@nextrush/stage-meta`; Node `>= 24` is the floor.
- **Project:** `AGENTS.md` §4 and §7; teardown ordering from `openspec/specs/graceful-shutdown/spec.md`.
- **External (from design research, `E-10`):** BullMQ custom job IDs cannot contain `:` or be purely numeric. SQS batch entry IDs allow up to 80 characters. SQS FIFO deduplication lasts five minutes. Cloudflare Cron Triggers are UTC-only and Cloudflare Queues deliver at least once without producer deduplication. `setTimeout` delays above `2^31 - 1` ms (about 24.85 days) overflow.

---

## 5. Impact

### 5.1 Affected surface

- **Packages / modules:** new `@nextrush/schedule`; `Extension` in `@nextrush/types`; `Application` in `@nextrush/core`; `serve()` in the Node, Bun, and Deno adapters; model building in `@nextrush/ax`.
- **Public APIs / contracts:** the `@nextrush/schedule` and `@nextrush/schedule/testing` exports, optional `Extension.onServe?()`, `Application.notifyServed()` for server adapters, read-only `extensions` on `ApplicationLedgerSnapshot`, and an optional `extensionSnapshots` field on `ApplicationModel`.
- **Runtimes / adapters:** Node, Bun, and Deno gain the hook. Edge, serverless, and Next.js are unchanged and drive the engine through `tick()`, `trigger()`, and `execute()`.
- **Data / storage:** the `Occurrence` v1 envelope may sit in external queues. The framework stores nothing.
- **Users / contributors:** application developers gain an opt-in API; extension authors gain `onServe` and AX visibility.
- **Dependencies / integrations:** `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage-meta`, and type-only `@nextrush/types`. Soft integration with `@nextrush/observe` and `@nextrush/tenancy`.

### 5.2 Explicitly not affected

- The HTTP request path, router, and middleware. The scheduler adds no per-request work.
- `DeadlineScheduler` in `@nextrush/runtime`, which remains dedicated to request deadlines.
- `@nextrush/class` in v1.
- Existing extensions that do not implement `onServe`.

### 5.3 Documentation impact

- **README:** `Yes` — new package README with the recipes in §8.7.
- **ARCHITECTURE:** `Yes` — new package architecture document; core, adapter, and AX docs describe the hook and sweep.
- **Other docs / examples / migration guide:** `docs/audits/03-gap-checklist.md` (`T045`, `T046`), public package counts and registry entries, generated AX artifacts, and an OpenSpec change before release.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

| Problem | Requirement | Proposed response | Expected result |
|---|---|---|---|
| PROB-01 | REQ-02, REQ-03 | One owned calendar engine with explicit policies | Identical occurrences on every runtime |
| PROB-02 | REQ-07 | `Extension.onServe?()` and an inert `setup()` | Inspection and cold starts never start jobs |
| PROB-03 | REQ-04, REQ-05, REQ-06 | Canonical envelope and three seams | Broker swaps touch glue only |
| PROB-04 | REQ-10 | Generic extension provider sweep | `nextrush doctor` reports scheduler risks |
| PROB-05 | REQ-08 | Drain budget below core's deadline | Dependent teardown still runs |
| PROB-06 | REQ-09 | `TenantBinding` resolved per run | Suspended tenants stop running |

### 6.2 Design overview

The inclusion test for any feature is: **does it need durable shared state, or does it manage work after handoff?** If either answer is yes, it belongs to infrastructure.

| Concern | `@nextrush/schedule` owns | External infrastructure or the application owns |
|---|---|---|
| Calendar and DST | Parsing, IANA zones, DST policy, `next()` and `previous()` | Business and holiday calendars |
| Identity | Deterministic `id` and versioned envelope | Idempotency records and fencing at the resource |
| Triggering | One in-process timer, `tick()`, `trigger()` | Durable timers, leader election, per-user schedule rows |
| Coordination | Calling `claim` and failing closed | The atomic store behind it |
| Execution | Inline call, overlap guard, cooperative timeout, drain | Queues, retries, backoff, DLQ, concurrency, scale |
| Tenancy | Fresh resolution, admission, binding, isolation | Tenant lookup, fan-out, quotas, partitioning |
| Operations and AX | `inspect()`, `explain()`, doctor checks, events, soft tracing | Run history, dashboards, alerting |

External infrastructure includes BullMQ, Redis, AWS SQS and EventBridge, Cloudflare Cron Triggers, Queues and Durable Objects, pg-boss, Vercel, and QStash. Each job has one calendar owner: either NextRush evaluates the calendar from a heartbeat, or the platform evaluates it and NextRush runs the handler.

### 6.3 Scope of the proposal

- **Introduced:** `@nextrush/schedule`, `Extension.onServe?()`, extension-aware AX collection.
- **Changed:** `serve()` on Node, Bun, and Deno notifies core after listening.
- **Preserved:** `setup()`, `destroy()`, `ready()`, fetch boot behaviour, and existing `ApplicationModel` output.
- **Removed / deprecated:** None.

### 6.4 Solution-space evaluation

| Candidate | Requirements fit | Compatibility / risk | Efficiency / complexity / operations | Decision |
|---|---|---|---|---|
| Occurrence engine with function seams | Meets all | Additive; delivery guarantee depends on the broker | Small owned engine; no new infrastructure | `Selected` |
| Framework store with retries, leases, and DLQ | Violates composition driver | Conflicts with ADR-0043 | Re-implements a broker and its operations | `Rejected` |
| First-party vendor adapters | Partial; lock-in per adapter | Vendor SDK churn | One adapter per platform | `Rejected` |
| Wrap a third-party cron library | Partial; inherited defaults | Supply-chain and parser risk | Less owned code, less control | `Rejected` (fallback) |
| Status quo | None | None for the framework | Cost paid by every application | `Rejected` |

- **Hard constraints:** portability, no durable state in the framework, no activation outside serving.
- **Selection rationale:** The occurrence engine keeps the parts every deployment needs and leaves the parts brokers already do well.
- **Remaining uncertainty:** If maintaining DST fixtures proves too costly, a third-party engine can sit behind the same `CronSchedule` interface.

---

## 6a. Trade-offs

| Benefit | Accepted cost / limitation | Why this trade-off is reasonable |
|---|---|---|
| No broker duplication | Inline failures are not retried | Hidden retries multiply side effects; brokers do this durably |
| Bounded catch-up | `missed: 'once'` drops all but the latest missed run | Replaying a backlog can overload a recovering system |
| No silent day-matching surprises | Some crontab expressions need `dayMatch` | Cron implementations disagree on OR versus AND |
| Claim-once without lock release | A crash after claiming loses that run | Releasing early lets a late replica run it again |
| Synchronous `explain()` | A small pure-JS SHA-256 is maintained in-repo | `crypto.subtle` is async only; the hash is used for identity, never for secrecy |
| Automatic activation | One more lifecycle hook in core | Every alternative fires in the wrong process or needs boilerplate |

---

## 7. Architecture

### 7.1 Current architecture (before)

Every consumer of an application reaches extension `setup()` through the same `ready()` call, so an extension cannot tell serving from inspection.

```mermaid
flowchart LR
    S["serve()"] --> R["app.ready()"]
    F["fetch cold start"] --> R
    I["inspect --ir"] --> R
    R --> E["Extension.setup()"]
```

### 7.2 Proposed architecture (after)

The diagram shows that all trigger sources share one pipeline and that `execute` re-enters it after the broker.

```mermaid
flowchart TD
    T["in-process timer (onServe)"] --> P["calendar engine"]
    K["tick()"] --> P
    G["trigger()"] --> P
    P --> O["Occurrence v1"]
    O --> C{"claim? (optional)"}
    C -->|won or absent| D{"dispatch configured?"}
    C -->|lost| X["skipped"]
    D -->|yes| B["external broker"]
    D -->|no| V["overlap guard"]
    B --> E["execute(): validate envelope"]
    V --> N["tenant bind + observe span"]
    E --> N
    N --> H["handler(run)"]
```

### 7.3 Architecture rationale

- **Ownership:** The scheduler instance owns its registry, timer, and in-flight set. Core owns when `onServe` fires. Brokers own queued messages.
- **Boundaries:** `@nextrush/schedule` depends only on L1. `@nextrush/ax` and `@nextrush/core` know nothing about scheduling.
- **Data / control flow:** Trigger, compute, claim, then dispatch or run. Tenant resolution happens at execution time.
- **Why this shape:** Splitting production (`dispatch`) from consumption (`execute`) lets both sides share job definitions across processes.
- **Coupling / cohesion:** Seams are plain functions. Tenancy and tracing are structural.
- **Failure domains:** A failing job does not stop other jobs. A failing claim store stops only claimed runs.
- **Extension points:** `claim`, `dispatch`, `tenants`, `onEvent`.

### 7.4 Architecture quality review (when relevant)

- **Ownership:** One mutable state owner per scheduler.
- **Dependency direction:** L3 to L1 only.
- **State:** The only module-level state is a bounded cache of immutable `Intl.DateTimeFormat` instances.
- **Concurrency:** Overlap is skipped by default; there is no internal queue.
- **Complexity:** No store abstraction, worker pool, or timing wheel.
- **Known anti-patterns:** See §8.10.

---

## 7a. Architecture Invariants

| Invariant | Treatment | Evidence / canonical source | Rationale if changed |
|---|---|---|---|
| Durable work lives in external systems | `Preserved` | ADR-0043 | — |
| Extensions boot at `ready()` | `Extended` | RFC-005, ADR-0002 | `onServe` adds a later, optional phase |
| Bounded, ordered teardown | `Preserved` | ADR-0012, `openspec/specs/graceful-shutdown/spec.md` | — |
| Decorators live in `@nextrush/class` | `Preserved` | RFC-007 §2 | — |
| Downward-only package layers | `Preserved` | ADR-0050 | — |
| Package-native AX providers | `Extended` | RFC-057, ADR-0042 | Providers are now read from extensions |
| Two-tier `ServerAdapter` / `FetchAdapter` split | `Preserved` | `openspec/specs/runtime-adapter-contract/spec.md` | — |

---

## 8. Detailed Design

### 8.1 Public API / contract

**Contract status:** `Proposed new contract`. Names and semantics come from the approved design. The event, snapshot, and explanation shapes in §8.1.1 were left open there and follow the implementation.

#### 8.1.1 Types and entry points

```ts
import type { Extension } from '@nextrush/types';

export type Instant = number | string; // UTC epoch ms, or ISO 8601 with an offset
export type MaybePromise<T> = T | Promise<T>;
export type When = string | { readonly everyMs: number } | 'external';

export interface Occurrence {
  readonly v: 1;
  readonly id: string; // nr_<job>_<32 hex>, at most 80 chars
  readonly job: string;
  readonly scheduledAt: number; // UTC epoch ms
  readonly slot: string; // '2027-03-14T02:30' (fixed) or '@<epoch ms>' (interval, external)
  readonly tz: string;
  readonly tenantId?: string;
  readonly key?: string; // distinguishes schedules within one job and tenant
}

export interface ScheduleRun extends Occurrence {
  readonly signal: AbortSignal;
  readonly state: Record<string | symbol, unknown>;
}

export type ClaimFn = (occurrence: Occurrence, ttlMs: number, signal: AbortSignal) => MaybePromise<boolean>;
export type DispatchFn = (occurrence: Occurrence, signal: AbortSignal) => MaybePromise<unknown>;

// Structural subset of the L1 Tenant type, so a full TenantContext is accepted unchanged.
export interface ScheduleTenant {
  readonly tenantId: string;
}

export interface TenantBinding {
  resolve(tenantId: string, signal: AbortSignal): MaybePromise<ScheduleTenant | null | undefined>;
  run?<R>(tenant: ScheduleTenant | undefined, fn: () => R): R;
}

export interface ScheduleOptions {
  readonly tz?: string; // default 'UTC'
  readonly trigger?: 'auto' | 'manual' | { readonly everyMs: number }; // default 'auto'
  readonly claim?: ClaimFn;
  readonly dispatch?: DispatchFn;
  readonly tenants?: TenantBinding;
  readonly needs?: readonly string[];
  readonly drainTimeoutMs?: number; // default 10_000
  readonly onEvent?: (event: ScheduleEvent) => void;
}

export interface JobOptions {
  readonly tz?: string;
  readonly overlap?: 'skip' | 'allow'; // default 'skip'
  readonly missed?: 'once' | 'skip'; // default 'once'
  readonly timeoutMs?: number;
  readonly dayMatch?: 'any' | 'all';
  readonly scope?: 'global' | 'tenant'; // default 'global'
}

export type ScheduleOutcome =
  | { readonly status: 'completed' | 'dispatched'; readonly id: string }
  | {
      readonly status: 'skipped';
      readonly id: string;
      readonly reason: 'overlap' | 'claimed' | 'missed' | 'tenant-inactive';
    };

export interface Scheduler extends Extension<{ readonly schedule: Scheduler }> {
  readonly name: 'schedule';
  cron(job: string, when: When, handler: (run: ScheduleRun) => unknown, options?: JobOptions): this;
  start(): void;
  stop(): Promise<void>;
  tick(input?: {
    readonly at?: Instant;
    readonly since?: Instant;
    readonly dispatch?: DispatchFn;
    readonly signal?: AbortSignal;
  }): Promise<readonly ScheduleOutcome[]>;
  trigger(
    job: string,
    input?: {
      readonly at?: Instant;
      readonly tenantId?: string;
      readonly key?: string;
      readonly tz?: string;
      readonly dispatch?: DispatchFn;
      readonly signal?: AbortSignal;
    },
  ): Promise<ScheduleOutcome>;
  execute(message: unknown, input?: { readonly signal?: AbortSignal }): Promise<ScheduleOutcome>;
  inspect(): ScheduleSnapshot;
  explain(job: string, options?: { readonly from?: Instant; readonly count?: number }): ScheduleExplanation;
}

export interface Slot {
  readonly at: number;
  readonly slot: string;
  readonly adjustment?: 'gap' | 'fold';
}

export interface CronSchedule {
  readonly kind: 'fixed' | 'interval';
  next(after: Instant): Slot; // strictly after
  previous(atOrBefore: Instant): Slot; // inclusive
}

export declare function createSchedule(options?: ScheduleOptions): Scheduler;
export declare function parseCron(expr: string, options?: Pick<JobOptions, 'tz' | 'dayMatch'>): CronSchedule;
```

Event and diagnostic shapes:

```ts
export interface ScheduleEvent {
  readonly type: 'completed' | 'dispatched' | 'skipped' | 'failed' | 'drain-timeout';
  readonly job?: string;
  readonly id?: string;
  readonly reason?: 'overlap' | 'claimed' | 'missed' | 'tenant-inactive';
  readonly code?: string; // for example 'SCHEDULE_DRAIN_TIMEOUT'
  readonly error?: unknown;
}

export interface ScheduleSnapshot {
  readonly tz: string;
  readonly trigger: 'auto' | 'manual' | { readonly everyMs: number };
  readonly seams: { readonly claim: boolean; readonly dispatch: boolean; readonly tenants: boolean };
  readonly jobs: readonly {
    readonly job: string;
    readonly when: When;
    readonly kind: 'fixed' | 'interval' | 'external';
    readonly tz: string;
    readonly overlap: 'skip' | 'allow';
    readonly missed: 'once' | 'skip';
    readonly scope: 'global' | 'tenant';
  }[];
}

export interface ScheduleExplanation {
  readonly job: string;
  readonly tz: string;
  readonly kind: 'fixed' | 'interval' | 'external';
  readonly entries: readonly {
    readonly id: string;
    readonly at: number;
    readonly utc: string;
    readonly local: string;
    readonly offsetMinutes: number;
    readonly slot: string;
    readonly adjustment?: 'gap' | 'fold';
  }[];
}
```

- **Inputs and validation:** Expressions, zones, durations, and duplicate names are validated in `createSchedule()` and `cron()`. Construction and registration start no timer and read no clock.
- **Outputs and errors:** Scheduler failures are `ScheduleError` instances; handler and `dispatch` errors on `trigger()` and `execute()` propagate unchanged (§8.5). Skips are outcomes, not errors.
- **Compatibility:** `Occurrence.v` is `1`. Consumers reject unknown versions.

#### 8.1.2 Calendar rules

| Form | Meaning |
|---|---|
| `'m h dom mon dow'` | Five-field cron with `*`, lists, ranges, steps, `JAN`–`DEC`, `SUN`–`SAT`. `0` and `7` both mean Sunday. Presets: `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`. |
| `{ everyMs }` | Fixed period of at least 1000 ms, anchored to the Unix epoch so every replica computes the same slots. Classified `interval`. |
| `'external'` | No local calendar. Runs only through `trigger()` or `execute()`. |

- **Parser bounds:** at most 256 characters, a single-pass scanner without regular expressions, bounds checked before expansion, and fixed integer bitmasks.
- **Day matching:** when both day-of-month and day-of-week are restricted, `dayMatch` is required. `'any'` matches either field and `'all'` requires both. Omitting it raises `SCHEDULE_AMBIGUOUS_DAY`.
- **Impossible dates** such as February 30 raise `SCHEDULE_UNREACHABLE_DATE`. Dates missing from some months are skipped in those months.
- **Unsupported syntax:** six-field and Quartz expressions raise `SCHEDULE_INVALID_CRON` with a fix such as `Use { everyMs: 10_000 } for sub-minute schedules`.
- **Zones:** `'UTC'` and `Area/Location` IANA IDs. `Etc/*`, raw offsets, and abbreviations raise `SCHEDULE_INVALID_TZ`. The host zone is never read. The supplied ID is kept as given.
- **Search:** jumps by month, day, hour, and minute over a nine-year horizon, which covers February 29 across 2100.

#### 8.1.3 DST rules

An expression is `interval` when its minute or hour field contains `*` or a step. Otherwise it is `fixed`.

| Kind | Example | Gap | Fold | Identity slot |
|---|---|---|---|---|
| `fixed` | `0 9 * * *` | Runs at the transition instant; colliding times merge; `adjustment: 'gap'` | First occurrence only; `adjustment: 'fold'` | Local wall time `YYYY-MM-DDTHH:mm` |
| `interval` | `*/15 * * * *` | Skipped | Runs in both passes | `@<utcEpochMs>` |

Offsets come from actual zone data, which covers 30-minute shifts, midnight transitions, and skipped days. Because a fixed job's slot is wall time, two engines that choose different fold instants still agree on the ID.

#### 8.1.4 Occurrence identity

`id = "nr_" + <job> + "_" + hex32`, where `hex32` is the first 32 hex characters (128 bits) of the SHA-256 of the canonical JSON tuple `[job, tenantId ?? null, key ?? null, slot]`.

- The fixed parts take 36 characters, so the `<job>` segment is the first 44 characters of the name with anything outside `[A-Za-z0-9_-]` replaced by `-`. The full job name stays in the hash input.
- The `nr_` prefix keeps the ID non-numeric, and the alphabet excludes `:`.
- `tenantId` and `key` appear only inside the hash. This keeps them out of broker IDs and logs. It is not anonymisation, because the envelope still carries `tenantId` and an unkeyed hash of guessable input can be confirmed.
- `tz` and `scheduledAt` are excluded from the hash so alias rewriting and tzdata updates do not change a fixed job's identity.
- Hashing is synchronous so `explain()` can return exact IDs.

#### 8.1.5 Seams and entry points

The two producer-side seams, `claim` and `dispatch`, connect the engine to infrastructure. `execute` is the consumer-side counterpart of `dispatch`.

| Seam / entry | Contract |
|---|---|
| `claim(o, ttlMs, signal)` | Optional atomic claim-once. `true` proceeds and `false` yields `skipped: 'claimed'`. Errors and non-boolean results fail closed. A claim is never released. `ttlMs` is the gap to the next occurrence plus one hour, capped at 35 days (`'external'` jobs use the cap). |
| `dispatch(o, signal)` | Optional handoff. Resolves once the broker has accepted the envelope. `tick()` and `trigger()` accept a per-call override for invocation-scoped bindings. |
| `execute(message, { signal })` | Consumer side. Validates the envelope (own properties only, no prototype keys) and recomputes `id`. Skips `claim`, `dispatch`, and the overlap guard. Re-resolves the tenant and rethrows failures so the broker can retry or dead-letter. |
| `tick({ at, since, dispatch, signal })` | Evaluates `(since, at]` and emits at most the latest occurrence per job. The default window is one heartbeat period (60 s outside heartbeat mode); an omitted `at` is the current time floored to that period. All jobs settle before one `SCHEDULE_TICK_FAILED` is thrown, with the failures in an `AggregateError` cause. |
| `trigger(job, input)` | Sends one occurrence through the full pipeline. Cron and interval jobs snap `at` back to the latest slot. `'external'` jobs use `at` exactly. |
| `inspect()` | Deterministic, sorted, clock-free JSON with no secrets or tenant IDs. |
| `explain(job, { from, count })` | Synchronous dry run of 5 entries by default and at most 100, with UTC and local times, offsets, DST adjustments, and IDs. `'external'` jobs return no entries. |

- **Trigger modes:** `'auto'` starts the timer in `onServe()`. `'manual'` never starts it implicitly. `{ everyMs }` declares an external heartbeat period for `tick()` and doctor checks.
- **`missed`:** `'once'` runs the latest due occurrence after a delay. `'skip'` drops an occurrence that is late by at least the tolerance, which is the larger of 60 s and the heartbeat period. `missed` applies to the timer and `tick()` only. Neither replays a backlog, and occurrences that passed while the process was down are not recovered in-process.
- **`overlap` and `timeoutMs`:** `'skip'` suppresses an inline run while a previous run for the same job, tenant, and key is active. Dispatched runs leave concurrency to the broker. `timeoutMs` aborts `run.signal` and rejects with `SCHEDULE_TIMEOUT`, and the guard is held until the handler settles.

#### 8.1.6 Multi-tenancy

- A job with `scope: 'tenant'` requires `tenants` and a `tenantId` on each occurrence (`SCHEDULE_TENANT_REQUIRED`). Global jobs reject a `tenantId`. Tenant jobs are driven by `trigger()` and `execute()`; the timer and `tick()` leave them out.
- The envelope carries only `tenantId`. Immediately before the handler runs, `tenants.resolve()` loads current state.
- **Active-status check:** a run proceeds only for an active tenant. `null` or `undefined` yields `skipped: 'tenant-inactive'`. A resolved object that carries a `status` field is admitted only for an admitting value (`'active'` or `'ok'`); any other value is also skipped. A thrown error is a failure. A returned tenant whose `tenantId` differs from the requested one is rejected with `SCHEDULE_TENANT_MISMATCH`.
- The resolved tenant is stored at `run.state[TENANT_CONTEXT_KEY]` as a non-enumerable own property, so `getTenant(run)` and `requireTenant(run)` work.
- Every run gets a fresh `state`. When `tenants.run` is set it wraps every handler, including global jobs with `undefined`, which opens a fresh CLS scope and clears any tenant inherited from the caller.
- `@nextrush/schedule` has no runtime import from `@nextrush/tenancy`.

> **Contract reconciliation.** The approved design checked `status === 'active'` on the resolved tenant. The concurrent RFC-063 v2.2 tenancy contract removes the built-in status field, names the identifier `tenantId`, and expresses admission through resolver results. This RFC follows v2.2: the binding is structural, `tenants.resolve` normally expresses admission by returning `null`, and an optional `status` is still honoured. See Q-01.

#### 8.1.7 Observability

When the scheduler is bound to an app and `app.capabilities` holds an `OBSERVE_HANDLE_KEY` value with `runBackground`, each handler call runs inside `runBackground('schedule.<job>', fn)`. Without a handle the handler runs directly. A faulty tracer cannot skip or repeat the handler or replace its result. `onEvent` receives outcomes and failures. Timer-path failures with no `onEvent` go to `console.error`, because core's default logger discards output. An exception thrown by `onEvent` is isolated.

#### 8.1.8 Prerequisites in core and AX

```ts
export interface Extension<TDecorated = Record<string, never>> {
  // existing members unchanged
  onServe?(): void | Promise<void>;
}
```

| Caller | `onServe` runs? |
|---|---|
| Node, Bun, Deno `serve()` after the listener is bound (including wrappers that delegate to it) | Yes, once per lifecycle epoch |
| `app.ready()`, `app.start()` | No |
| `inspect`, `inspect --ir`, `doctor`, AX capture stubs | No |
| Edge and serverless `fetch()`, `toFetchHandler()`, `createHandler()` | No |
| In-process test harnesses | No |

- Server adapters call `app.notifyServed()`. It is idempotent within an epoch, does nothing while draining or closed, and re-arms for `createRestartableApp()`.
- If `onServe` throws, the adapter closes the listener and rejects `serve()`.
- Core exposes registered extensions read-only before boot as `extensions` on `ApplicationLedgerSnapshot`.
- `@nextrush/ax` collects `[DOCTOR_PROVIDER]` and `[INSPECT_PROVIDER]` from those extensions and from decorated values, once per object. Snapshots go in an optional `extensionSnapshots` field that is omitted when empty and excluded from model hashes. A throwing provider becomes an `NR_AX_PROVIDER_ERROR` check.

Doctor checks emitted by the scheduler, each with a distinct `target` per job: a timer with neither `claim` nor `dispatch`; a fixed job that hits a DST transition within 366 days; `claim` combined with `dispatch`; uneven steps such as `*/45`; a heartbeat coarser than a job's period; and a tenant job with a calendar that only `trigger()` can drive.

### 8.2 Internal components and responsibilities

| Component | Responsibility | Owns state/resources? | Depends on |
|---|---|---|---|
| Cron parser | Expression to bitmasks and kind | No | Errors |
| Zone resolver | Offsets, gaps, folds | Bounded LRU of 128 formatters | `Intl.DateTimeFormat` |
| Engine | `next()` and `previous()` | No | Parser, zone resolver |
| Occurrence codec | ID derivation and validation | No | `@nextrush/http-codec` |
| Scheduler | Registry, pipeline, timer, drain | Yes — per instance | Engine, codec |
| AX surface | `inspect`, `explain`, providers | No | Engine, registry |
| Testing subpath | `createManualClock()`, `createTestSchedule()` | Per test instance | Scheduler |

### 8.3 Execution / lifecycle flow

```mermaid
sequenceDiagram
    participant A as serve()
    participant C as Application
    participant S as Scheduler
    A->>C: ready()
    C->>S: setup(ctx): bind and decorate only
    A->>A: bind listener
    A->>C: notifyServed()
    C->>S: onServe()
    S->>S: arm timer (trigger 'auto')
    A->>C: close({ timeout })
    C->>S: destroy(teardownCtx)
    S->>S: stop admission, drain, abort at 75%
    S-->>C: return before deadline
```

1. `setup()` binds the app and calls `ctx.decorate('schedule', scheduler)`. Binding one instance to a second live app raises `SCHEDULE_ALREADY_BOUND`.
2. `onServe()` arms a single `setTimeout` for the earliest due job, sleeping at most 60,000 ms. Each wake re-reads the wall clock. A per-job high-water mark prevents refiring after a backward clock step.
3. `destroy()` clears the timer and rejects new work with `SCHEDULE_STOPPED`.
4. The drain budget is `min(drainTimeoutMs, remainingMs() - 500)`, floored at zero. A finite `drainTimeoutMs` keeps the result finite when `remainingMs()` is `Infinity`.
5. At 75% of the budget, in-flight signals abort. If handlers are still running at the end, `destroy()` emits `SCHEDULE_DRAIN_TIMEOUT` and returns.
6. `destroy()` tolerates an instance that was never set up, and `setup()` works again after a rolled-back boot.

### 8.4 Data structures and state ownership

- **Data shape:** bitmasks per expression; a `Map` from job name to record; frozen envelopes.
- **Owner and lifetime:** the scheduler instance, from `createSchedule()` to `destroy()`.
- **Concurrency:** single-threaded event loop; the overlap guard is taken before the first `await`.
- **Resource limits:** 256-character expressions, 128-character identifiers, 128 cached formatters, nine-year horizon, 100 `explain()` entries, 35-day claim TTL.

### 8.5 Error handling and failure semantics

`ScheduleError extends NextRushError` and carries `code`, `status`, and `fix`. Echoed input is truncated and stripped of control characters.

| Condition | Expected behaviour | Observable result | Recovery / cleanup |
|---|---|---|---|
| Invalid cron, ambiguous days, impossible date, bad zone | Throw at registration | `SCHEDULE_INVALID_CRON`, `SCHEDULE_AMBIGUOUS_DAY`, `SCHEDULE_UNREACHABLE_DATE`, `SCHEDULE_INVALID_TZ` | Fix the definition |
| Duplicate or unknown job | Throw | `SCHEDULE_DUPLICATE_JOB`, `SCHEDULE_UNKNOWN_JOB` | Unknown jobs in `execute` reach the broker DLQ |
| Malformed or tampered envelope | Reject | `SCHEDULE_INVALID_MESSAGE` | Broker retry or DLQ |
| Invalid option or instant | Throw | `SCHEDULE_INVALID_OPTIONS`, `SCHEDULE_INVALID_INSTANT` | Correct the input |
| Missing tenant binding or ID | Reject | `SCHEDULE_TENANT_REQUIRED` | Supply `tenants` and `tenantId` |
| Resolver returns another tenant | Reject | `SCHEDULE_TENANT_MISMATCH` | Fix `tenants.resolve` |
| Work after stop | Reject | `SCHEDULE_STOPPED` | `start()` reopens a stopped scheduler; `setup()` reopens a destroyed one |
| Second app binding | Throw in `setup()` | `SCHEDULE_ALREADY_BOUND` | Create one instance per app |
| Handler throws on the timer path | Report, continue | `onEvent` failure | Next occurrence runs normally |
| Any job fails in `tick()` | Settle all, then throw | `SCHEDULE_TICK_FAILED` | Caller retries; IDs deduplicate |
| Handler throws in `execute()` or `trigger()` | Rethrow | Original error | Broker retry or DLQ; caller handles `trigger()` |
| `claim` throws | Do not run | `SCHEDULE_CLAIM_FAILED` | Restore the store |
| Run times out | Abort `run.signal` and reject | `SCHEDULE_TIMEOUT` | Depends on the path |
| Signal aborted before the handler starts | Reject | `SCHEDULE_ABORTED` | Caller decides; later aborts reach `run.signal` |
| Drain budget exhausted | Return | `SCHEDULE_DRAIN_TIMEOUT` event | Teardown continues |

### 8.6 Edge cases and boundaries

| Scenario | Expected behaviour | Verification reference |
|---|---|---|
| Next run is more than 24.85 days away | Timer wakes at least every 60 s and does not fire early | REQ-08 |
| Suspend, stall, or forward clock jump | Latest occurrence runs once under `missed: 'once'` | REQ-08 |
| Backward clock jump | No refire | REQ-08 |
| February 29 evaluated from March 2096 | Resolves to 2104 | REQ-02 |
| `*/15` across a fall-back hour | Runs in both passes | REQ-03 |
| Duplicate or late platform delivery | `trigger()` snaps to the same slot and ID | REQ-06 |
| Crash between `claim` and `dispatch` | That run is lost; prefer broker deduplication | REQ-05 |
| Expression changes while messages are queued | `execute()` accepts a well-formed envelope | REQ-05 |
| Tenant suspended after enqueue | `skipped: 'tenant-inactive'` | REQ-09 |
| No `AsyncLocalStorage` | `run.state` still carries the tenant | REQ-09 |
| Environments share a broker | Separate queues or key prefixes in the seam | REQ-05 |

### 8.7 Usage examples

Example status: `Proposed`. Imports, broker clients, and application helpers are omitted.

**Single node**

```ts
const app = createApp();
const schedule = createSchedule({ tz: 'Asia/Dhaka' });
schedule.cron('cleanup', '0 3 * * *', ({ signal }) => purgeSessions({ signal }));
app.extend(schedule);
await serve(app, { port: 3000, gracefulShutdown: true });
```

**BullMQ / Redis**

```ts
const schedule = createSchedule({
  dispatch: (o) => queue.add(o.job, o, { jobId: o.id, attempts: 5, backoff: { type: 'exponential', delay: 1000 } }),
});
schedule.cron('rollup', '*/5 * * * *', (run) => rollup(run.scheduledAt, run.id));
new Worker('jobs', (job) => schedule.execute(job.data), { connection });
app.extend(schedule);
```

For inline execution across replicas without a queue, replace `dispatch` with `claim: async (o, ttl) => (await redis.set(o.id, '1', 'PX', ttl, 'NX')) === 'OK'`.

**AWS EventBridge + SQS FIFO + Lambda**

```ts
const schedule = createSchedule({ trigger: { everyMs: 60_000 }, dispatch: (o) => sqs.send(new SendMessageCommand({
  QueueUrl, MessageBody: JSON.stringify(o), MessageDeduplicationId: o.id, MessageGroupId: o.tenantId ?? o.job })) });
schedule.cron('invoices', '0 2 * * *', (run) => sendInvoices({ idempotencyKey: run.id }));
export const heartbeat = (event: { time: string }) => schedule.tick({ at: event.time });
export const worker = async (event: SQSEvent) => ({ batchItemFailures: (await Promise.all(event.Records.map((m) =>
  Promise.resolve().then(() => schedule.execute(JSON.parse(m.body))).then(() => [], () => [{ itemIdentifier: m.messageId }])))).flat() });
```

EventBridge invokes `heartbeat` every minute with its scheduled time, and the SQS event source mapping for `worker` enables `ReportBatchItemFailures`.

**Cloudflare Cron + Queues**

```ts
const schedule = createSchedule({ trigger: { everyMs: 60_000 } });
schedule.cron('digest', '0 9 * * MON-FRI', (run) => sendDigest(run.id), { tz: 'Europe/Berlin' });
export default {
  scheduled: (c, env) => schedule.tick({ at: c.scheduledTime, dispatch: (o) => env.JOBS.send(o) }),
  queue: (batch) => Promise.all(batch.messages.map((m) => schedule.execute(m.body).then(() => m.ack(), () => m.retry()))),
};
```

**Multi-tenant with per-user IANA zones**

```ts
const schedule = createSchedule({ dispatch, tenants: { resolve: findActiveTenant, run: (tenant, fn) => tenantCls.run(tenant, fn) } });
schedule.cron('digest', 'external', (run) => sendDigest(requireTenant(run).tenantId, run.key, run.id), { scope: 'tenant' });
schedule.cron('sweep', '* * * * *', async ({ scheduledAt }) => {
  for (const s of await db.dueSchedules(scheduledAt, 500)) {
    await schedule.trigger('digest', { at: s.dueAt, tenantId: s.tenantId, key: s.id, tz: s.tz });
    await db.advance(s.id, s.dueAt, parseCron(s.cron, { tz: s.tz }).next(scheduledAt).at);
  }
});
```

`findActiveTenant` returns `null` for inactive tenants, and `db.advance` is a compare-and-set on the previous due time. For pg-boss, use `dispatch: (o) => boss.send(o.job, o, { singletonKey: o.id })` on a queue policy that enforces the key. For Vercel or QStash, authenticate the request in an application route and call `trigger(job, { at })`.

### 8.8 Resource and performance considerations

The scheduler is off the request path. `onServe` adds a one-time startup step, and the core bytes it costs must pass `validate:bundle-size`. No performance claim is made.

### 8.9 Algorithm and complexity assessment (when relevant)

- **Algorithm / strategy:** bitmask membership with hierarchical jump search; one timer over the registry.
- **Time complexity:** parsing is linear in expression length. Search is bounded by the horizon. Selecting due jobs is `O(n)` per wake for `n` registered jobs.
- **Space complexity:** `O(n)` plus in-flight runs.
- **Practical cost:** `Intl.DateTimeFormat` construction dominates, which the cache amortises.
- **Worst-case behaviour:** sparse expressions walk the full horizon and then fail.
- **Why this is appropriate:** registered jobs number in the tens or hundreds; large per-user populations live in a database behind one sweep job.
- **Measurement:** `Unknown`.

### 8.10 Architecture and design anti-pattern review (when relevant)

**Assessment:** Unbounded catch-up, retries, and caches are excluded by design. Mirrored execution paths are avoided by the single pipeline. Hidden activation is avoided by `onServe`. The hand-rolled SHA-256 is an accepted cost, contained to identity derivation and checked against `crypto.subtle` in tests.

### 8.11 Determinism and execution semantics (when relevant)

- **Ordering:** none across jobs.
- **Cancellation / timeout:** cooperative through `run.signal`.
- **Idempotency:** IDs are idempotency keys; handlers must enforce them.
- **Reentrancy:** a handler may call `trigger()` for another job.
- **Determinism:** engine output depends only on its inputs and the runtime's tzdata.

### 8.12 Data consistency and distributed behaviour (when relevant)

- **Consistency model:** none in the framework.
- **Atomicity:** only the `claim` call, supplied by the application.
- **Duplicate delivery / replay:** stable IDs enable deduplication downstream.
- **Ordering / delivery guarantees:** at-most-once per process inline; the broker's guarantee with `dispatch`. Exactly-once is never promised.
- **Coordination:** optional claim-once only.
- **Degradation:** claim and dispatch failures surface as errors and never fall back to unguarded inline execution.

---

## 9. Alternatives Considered

### 9.1 Framework-owned store with retries and leases

- **Approach:** A multi-method `ScheduleStore` with SQL and KV backends, retries, backoff, DLQ, and lease heartbeats.
- **Advantages:** Durable behaviour from one dependency.
- **Disadvantages:** Grows into a partial broker and takes on its operational burden.
- **Why not selected:** Conflicts with drivers 2 and 5 and with ADR-0043.
- **Failure modes / anti-patterns avoided:** A second, weaker queue implementation inside the framework.

### 9.2 Start on `ready()` or require a manual `start()`

- **Approach:** Arm the timer in `setup()`, or have users call `start()` after `serve()`.
- **Advantages:** No core change.
- **Disadvantages:** Both start timers inside tooling or cold starts (`E-04`, `E-05`).
- **Why not selected:** Violates driver 1.
- **Failure modes / anti-patterns avoided:** Production jobs executed by a diagnostic command.

### 9.3 Wrap an existing cron library

- **Approach:** Re-export a third-party engine behind `CronSchedule`.
- **Advantages:** Less calendar code to own.
- **Disadvantages:** Inherited DST and day-matching defaults, untyped errors, and exposure to upstream parser defects.
- **Why not selected:** Drivers 1 and 5. Retained as a fallback.

### 9.4 Status quo / do nothing

- **Outcome:** Applications keep integrating cron libraries individually.
- **Cost of no change:** Repeated lifecycle, DST, and tenancy mistakes with no AX visibility.

---

## 10. Rejected Ideas

- **Readable length-prefixed IDs such as `sched:5:t_1:...`** — Rejected because `:` is invalid in BullMQ and the tenant ID leaks.
- **One global DST option** — Rejected because interval jobs would stall for an hour at fall-back.
- **Mutex released after the run** — Rejected because a late replica would run the same occurrence.
- **Reusing `DeadlineScheduler`** — Rejected because it is built for request timeouts.
- **`@nextrush/schedule/class` subpath** — Rejected because RFC-007 places `@Cron` in `@nextrush/class`.

---

## 11. Risks & Mitigations

| ID | Failure scenario | Likelihood / impact | Detection / mitigation | Owner / residual risk |
|---|---|---|---|---|
| RISK-01 | Every replica runs every job | Medium / High | Doctor check; `claim` or `dispatch` recipes | App owner; single-node default remains |
| RISK-02 | DST defect in an uncommon zone | Medium / High | Fixtures and property tests | Maintainer; untested zones |
| RISK-03 | tzdata differs across a fleet | Medium / Medium | Wall-time IDs for fixed jobs; claim TTL margin | Operator; interval IDs can differ |
| RISK-04 | Tenancy contract shifts before merge | Medium / Medium | Structural binding; Q-01 | Maintainer |
| RISK-05 | A custom host never calls `onServe` | Low / High | Documented `start()`; adapter tests | Extension host author |
| RISK-06 | Users assume inline runs are durable | Medium / High | Explicit delivery contract in docs | Maintainer |
| RISK-07 | Parallel implementations diverge from §8 | Medium / Low | Reconciliation in `M-04` | Maintainer |

### 11.1 Failure analysis

A crash loses in-flight inline runs. With `dispatch`, a crash before handoff loses the run unless the caller replays the window with `tick({ since })`, and a crash after handoff is covered by the broker. Partial `tick()` failure is safe to retry only when downstream deduplication or idempotent handlers are in place. Clock-skewed replicas agree on IDs because IDs derive from slots.

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

| Surface | Impact | Evidence / rationale |
|---|---|---|
| Public API / types | `Additive` | Optional `onServe?()`; new package |
| Runtime / adapters | `Compatible` | No-op when no extension implements the hook |
| Configuration / errors | `Compatible` | New codes only in the new package |
| Persisted data / wire format | `None` | New envelope; nothing existing changes |
| Downstream packages / plugins | `Compatible` | Existing extensions that already expose providers will now appear in AX output |

### 12.2 Legacy and deprecated behaviour

Not applicable — no existing path is deprecated or removed. `setup()` and `destroy()` keep their contracts.

### 12.3 Compatibility strategy

**Chosen strategy:** Additive, opt-in change with a versioned envelope.
**Complexity guard:** No shims or dual paths are introduced.

### 12.4 Upgrade, downgrade, and version-skew behaviour

- **Upgrade:** Nothing required.
- **Downgrade:** Removing the package leaves queued envelopes in the broker; drain them first.
- **Mixed versions:** An older core or adapter ignores `onServe`, so the timer silently stays off. The scheduler's supported range and docs must require versions that include the hook (Q-03).
- **Persisted data:** ID derivation for `v: 1` is frozen. Any change needs a new version.
- **Test coverage:** Golden ID vectors pin the derivation.

### 12.5 Migration safety (when data or state changes)

Not applicable — the framework migrates no stored data.

### 12.6 Breaking-change approval gate

Not applicable — this RFC introduces no breaking change.

---

## 13. Cross-Cutting Concerns

### 13.1 Security and privacy

- **Assets / trust boundaries:** Job execution and tenant isolation. Cron strings from end users and envelopes from brokers are untrusted input.
- **Threats / entry points:** Parser exhaustion, forged envelopes, prototype pollution, cross-tenant runs, log injection.
- **Validation / identity / access:** Bounded parser, strict envelope validation, `Map` registry, fresh tenant resolution. The recomputed ID detects corruption and is not authentication; broker access control is the trust boundary.
- **Sensitive data / supply chain:** No payloads in envelopes, no tenant IDs in IDs or snapshots, no third-party runtime dependencies.
- **Response:** Applications that accept user schedules should enforce a minimum interval with `next()` and per-tenant quotas.

### 13.2 Reliability and concurrency

- **Partial failure / retries / idempotency:** §8.12 and §11.1.
- **Race conditions / ordering / isolation:** Overlap guard per job, tenant, and key; fresh state per run.
- **Resource lifecycle / cleanup / limits:** §8.3 and §8.4. Enable `gracefulShutdown` so signals trigger the drain.

### 13.3 Performance and scalability

- **Hot-path / allocation / memory impact:** None per request.
- **Workload / throughput / latency / startup impact:** `UNMEASURED`.
- **Scale limits / backpressure:** Scale out through `dispatch`. `overlap: 'allow'` is unbounded by choice of the caller.

### 13.4 Runtime, portability and dependencies

- **Runtime / adapter differences:** The timer is for long-lived servers. Workers and Lambda use `tick()`, `trigger()`, and `execute()` and must await them.
- **Platform / hardware assumptions:** `Intl.DateTimeFormat` with IANA data, `AbortController`, `setTimeout`.
- **New or changed dependencies:** L1 workspace packages only.

### 13.5 Observability and operability

- **Logs:** `onEvent` stream, with `console.error` fallback for unobserved timer failures.
- **Metrics:** Derived by the application from `onEvent`.
- **Traces / profiles:** `runBackground` spans when observe is attached.
- **Diagnostics:** `inspect()`, `explain()`, doctor checks.
- **Failure detection:** Failure and `SCHEDULE_DRAIN_TIMEOUT` events.
- **Sensitive-data controls:** Span names and labels use job names only.
- **Operational owner:** The application operator.

### 13.6 Dependency and supply-chain impact (when relevant)

Not applicable — no third-party runtime dependency is added.

### 13.7 Accessibility, usability, and developer experience (when relevant)

- **Workflow / recovery:** Each error names the fix; `explain()` previews behaviour before deploy.
- **Accessibility / discoverability:** Jobs appear in `nextrush inspect` and `nextrush doctor`.

---

## 14. Success Metrics

### 14.1 Outcome measures

| Requirement | Success condition | How it is measured / verified | Baseline | Target |
|---|---|---|---|---|
| REQ-01 | Portable source and allowed dependencies | `validate:v5-invariants`, `validate:architecture-boundaries` | N/A | Pass |
| REQ-02 – REQ-04 | Calendar, DST, and ID invariants hold | Unit and property tests | N/A | All pass |
| REQ-05, REQ-06, REQ-09 | Seam and tenancy semantics hold | Integration tests | N/A | All pass |
| REQ-07, REQ-08 | Lifecycle table and drain bound hold | Core and adapter tests | N/A | All pass |
| REQ-10 | Providers visible; no hash drift | AX tests | N/A | All pass |

### 14.2 Benchmark protocol (when relevant)

Not applicable — this RFC sets no performance target.

### 14.3 Operational objectives (when relevant)

Not applicable — availability objectives belong to the deployment and its broker.

---

## 15. Implementation Plan & Testing

### Agent execution contract

Follow `AGENTS.md`, including test-first development. Keep to the scope in §4, record deviations in §18 or §19, and update §15.1 together with the Progress Tracker.

### 15.1 Milestones

| ID | Outcome / owner / dependency | Checkable exit condition | Status | Evidence / blocker |
|---|---|---|---|---|
| M-01 | `onServe` lifecycle in types, core, and server adapters; owner: framework engineering; depends on: — | REQ-07 tests pass on Node, Bun, and Deno | `🔄 In progress` | — |
| M-02 | Extension provider sweep in `@nextrush/ax`; owner: framework engineering; depends on: — | REQ-10 AX tests pass with unchanged `modelHash` | `🔄 In progress` | — |
| M-03 | `@nextrush/schedule` package; owner: framework engineering; depends on: — | Build, typecheck, lint, and tests for REQ-01 – REQ-12 pass | `🔄 In progress` | — |
| M-04 | Integration and release readiness; owner: project maintainer; depends on: M-01, M-02, M-03 | End-to-end `serve()` test, governance registration, docs, changeset, and repository gates pass | `⬜ Not started` | — |

### 15.2 Delivery sequence

```mermaid
flowchart TD
    M1[M-01: onServe] --> M4[M-04: integration]
    M2[M-02: AX sweep] --> M4
    M3[M-03: schedule package] --> M4
```

### 15.3 Testing and verification strategy

| Requirement / risk | Verification method | Test level | Pass condition | Evidence location |
|---|---|---|---|---|
| REQ-01 | Register in `PORTABLE_DIRS` and the layer map | Static | Validators exit 0 | `Pending` |
| REQ-02, REQ-03 | `fast-check` monotonicity and `next`/`previous` symmetry; DST fixtures for New York, Berlin, Lord Howe, Kathmandu, Dhaka, Apia | Unit | Invariants hold | `Pending` |
| REQ-04 | Property test and comparison with `crypto.subtle` | Unit | Format and digest match | `Pending` |
| REQ-05, REQ-06 | Simulated broker round trip; claim failure | Integration | Outcomes per §8.1.5 | `Pending` |
| REQ-07 | Real `serve()` versus `ready()` and fetch | E2E | Hook counts per §8.1.8 | `Pending` |
| REQ-08 | Virtual clock over 400 days; handler ignoring abort | Unit | No early fire; timely return | `Pending` |
| REQ-09 | Active, inactive, mismatched tenants; concurrent runs | Integration | No leakage | `Pending` |
| REQ-10 – REQ-12 | Pre-boot inspection, observe handle presence | Integration | Behaviour per §8.1 | `Pending` |

### 15.4 Backward-compatibility and regression test plan

- **Existing supported API:** Existing core, adapter, and AX suites pass unchanged.
- **Deprecated paths / legacy data / removal tests:** Not applicable.
- **Previous versions / adapters:** Conformance runs on each affected runtime; others are recorded as `UNMEASURED`.
- **Regression cases:** `ready()` during inspection never starts a timer.

### 15.5 Rollout, release, and adoption plan (when relevant)

- **Release path:** Changesets for each touched package; the hook ships no later than the scheduler.
- **Enablement:** Opt-in installation.
- **Adoption / migration guidance:** README recipes.
- **Disablement / rollback trigger:** §16.
- **Completion criteria:** `M-04` exit condition.

### 15.6 Verification coverage and completion gate

- [x] Every Must requirement has an acceptance condition.
- [x] Every applicable requirement maps to a verification method.
- [ ] Relevant boundaries, invalid inputs, and failure paths are covered.
- [ ] Existing supported behaviour is regression-tested.
- [ ] Adapter behaviour is tested on each affected runtime.
- [ ] Security and dependency checks are complete.
- [ ] Documentation listed in §5.3 is updated.
- [ ] Milestone exit conditions are met and evidence is linked.

### 15.7 Agent handoff and execution record

- **Completed:** RFC-065, ADR-0051, index entries, and checklist revision. No delivery milestone is complete.
- **In progress:** `M-01`, `M-02`, `M-03`.
- **Checks executed:** `pnpm validate:v5-invariants` and `pnpm validate:doc-links` on the documentation change.
- **Checks not executed:** Package tests; no implementation existed on this branch.
- **Next action:** Integrate the three implementation branches in `M-04`.
- **Progress refreshed:** `Yes`

---

## 16. Rollback & Recovery

- **Rollback / recovery trigger:** Duplicate or missing runs, activation outside serving, or adapter startup regressions.
- **Decision authority:** Project maintainer; application operators for their deployments.
- **Rollback steps:** Set `trigger: 'manual'` or disable the external heartbeat, stop consumers, then revert.
- **Data and external side effects:** Side effects of executed jobs need application-level compensation.
- **Compatibility during rollback:** Drain or retain queued `v: 1` envelopes.
- **Verification after recovery:** `inspect()` and broker metrics confirm the expected jobs.
- **Known limitations:** Missed inline runs are not replayed automatically.
- **Forward recovery and reconciliation:** Prefer a patch release. Replay a window with `tick({ since, at })` or individual `trigger()` calls.

---

## 17. Future Work

- **`@Cron` in `@nextrush/class`** — a thin binding over this engine once the v1 API is stable.
- **Re-evaluation of `T045`** — any future queue work starts from composition with existing brokers.

---

## 18. Open Questions

| ID | Question | Blocks / status | Owner / needed by |
|---|---|---|---|
| Q-01 | Confirm the final `TenantContext` shape and that `TENANT_CONTEXT_KEY` lands in `@nextrush/stage-meta` before release. | Blocks release of tenancy binding; Open | Project maintainer; `M-04` |
| Q-02 | Names for the core notification entry and pre-boot extension access. | Resolved: `notifyServed()` and `ApplicationLedgerSnapshot.extensions` | `M-01` |
| Q-03 | How to detect an older core that ignores `onServe`. | Blocks release; Open | Project maintainer; `M-04` |
| Q-04 | Exact lateness tolerance for `missed: 'skip'` and default `since` outside heartbeat mode. | Resolved in §8.1.5 | `M-03` |
| Q-05 | Whether `execute()` also accepts a bare `{ job, at }` message from vendor schedulers. | Resolved: no. `execute()` requires a full envelope; vendor schedulers call `trigger(job, { at })` | `M-03` |

---

## 19. Decisions Log

| Date / ID | Question / topic | Decision | Rationale / consequence | Owner |
|---|---|---|---|---|
| `2026-12-31 · DEC-01` | Engine or broker | Occurrence engine with `claim`, `dispatch`, `execute` | Aligns with ADR-0043 | Project maintainer |
| `2026-12-31 · DEC-02` | Activation | Add `Extension.onServe?()` | `ready()` also runs in tooling | Project maintainer |
| `2026-12-31 · DEC-03` | AX visibility | Generic pre-boot extension sweep | Benefits every extension | Project maintainer |
| `2026-12-31 · DEC-04` | Defaults | `missed: 'once'`, explicit `dayMatch`, no built-in retries | Predictable failure behaviour | Project maintainer |
| `2026-12-31 · DEC-05` | Checklist | Revise `T046`; add a strategy note to `T045` | Records the change of direction | Project maintainer |

### 19.1 Final decision record

- **Outcome:** `Approved`
- **Decision owner:** `Project maintainer`
- **Date:** `2026-12-31`
- **Conditions / follow-ups:** §2.1 conditions; Q-01 and Q-03 before release.
- **ADR:** [ADR-0051](../../adr/class-runtime/ADR-0051-composable-occurrence-engine-and-onserve-activation.md)
- **Implementation authorisation / tracking:** Authorised by the maintainer on `2026-12-31`; tracked in §15.1.

---

## 20. References

### Repository sources

- [packages/types/src/extension.ts](../../../packages/types/src/extension.ts)
- [packages/core/src/application.ts](../../../packages/core/src/application.ts)
- [packages/core/src/lifecycle.ts](../../../packages/core/src/lifecycle.ts)
- [packages/runtime/src/boot-gate.ts](../../../packages/runtime/src/boot-gate.ts)
- [packages/adapters/node/src/adapter.ts](../../../packages/adapters/node/src/adapter.ts)
- [packages/ax/src/model.ts](../../../packages/ax/src/model.ts)
- [packages/dev/src/commands/app-ax.ts](../../../packages/dev/src/commands/app-ax.ts)
- [packages/stage-meta/src/symbols.ts](../../../packages/stage-meta/src/symbols.ts)
- [packages/observe/src/observe-handle.ts](../../../packages/observe/src/observe-handle.ts)

### Related engineering records

- [ADR-0051](../../adr/class-runtime/ADR-0051-composable-occurrence-engine-and-onserve-activation.md), [ADR-0043](../../adr/framework-composition/ADR-0043-execution-boundary-and-resource-ownership.md), [ADR-0012](../../adr/class-runtime/ADR-0012-bounded-teardown-lifecycle.md), [ADR-0002](../../adr/framework-composition/ADR-0002-extension-model.md), [ADR-0042](../../adr/framework-composition/ADR-0042-package-native-ax-architecture.md), [ADR-0050](../../adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md)
- [RFC-005](005-plugin-system.md), [RFC-007](007-class-consolidation.md), [RFC-022](022-bounded-teardown-lifecycle.md)
- [Gap checklist](../../audits/03-gap-checklist.md), items `T045` and `T046`

### External specifications and prior art

These sources informed the design research. They were not re-fetched for this document, so recheck limits before relying on them.

- [BullMQ job IDs](https://docs.bullmq.io/guide/jobs/job-ids) — ID restrictions.
- [Amazon SQS message quotas](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/quotas-messages.html) and [EventBridge Scheduler schedule types](https://docs.aws.amazon.com/scheduler/latest/UserGuide/schedule-types.html).
- [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) and [Queues limits](https://developers.cloudflare.com/queues/platform/limits/).
- [How to do distributed locking](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html) — why claims are an efficiency guard only.

### Verification artefacts

- **Benchmark / profile report:** N/A
- **Test / CI run:** Pending `M-01` – `M-04`
- **Migration rehearsal:** N/A
- **Threat / risk review:** §11 and §13.1
