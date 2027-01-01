# @nextrush/schedule - Architecture

> Computes deterministic job occurrences and sends every trigger source through one pipeline. Consumer usage is in [README.md](./README.md).

| | |
| --- | --- |
| **Package** | `@nextrush/schedule` (`1.0.0-beta.0`) |
| **Dependencies** | `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage-meta`, type-only `@nextrush/types` |
| **Entry points** | `.` and `./testing` |
| **State** | Per scheduler instance, plus a bounded module-level zone cache |
| **Design record** | RFC-065 and ADR-0051 |

## Modules

| Module | Responsibility |
| --- | --- |
| [`cron.ts`](./src/cron.ts) | Regex-free parser producing bitmasks and the `fixed`/`interval` kind |
| [`zone.ts`](./src/zone.ts) | Offset lookup, transition search, gap and fold resolution |
| [`engine.ts`](./src/engine.ts) | Jump search for the next and previous slot |
| [`occurrence.ts`](./src/occurrence.ts) | Synchronous SHA-256 identity and envelope validation |
| [`scheduler.ts`](./src/scheduler.ts) | Registry, pipeline, timer, lifecycle, drain |
| [`tenant.ts`](./src/tenant.ts) | Tenant admission and state binding |
| [`ax.ts`](./src/ax.ts) | Snapshot, explanation, doctor checks |
| [`testing.ts`](./src/testing.ts) | Manual clock injected through the internal `buildScheduler` |

## Pipeline

```mermaid
flowchart TD
    T["timer / tick() / trigger()"] --> M{"late and missed: skip?"}
    M -->|yes| S["skipped"]
    M -->|no| G{"inline and overlapping?"}
    G -->|yes| S
    G -->|no| C{"claim won?"}
    C -->|no| S
    C -->|yes or absent| D{"dispatch set?"}
    D -->|yes| B["broker"]
    D -->|no| N["resolve tenant"]
    B --> E["execute(): validate envelope"]
    E --> N
    N --> H["observe span, tenant scope, handler"]
```

The overlap guard is taken before `claim` so that a run skipped for overlap does not consume the claim another replica could use. Each run owns an `AbortController` that follows the caller's signal.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> running: start() or onServe() in auto mode
    idle --> stopped: stop()
    running --> stopped: stop()
    stopped --> running: start()
    idle --> destroyed: destroy()
    running --> destroyed: destroy()
    stopped --> destroyed: destroy()
    destroyed --> idle: setup()
```

`setup()` only binds and decorates. Work is admitted in `idle` and `running`. After a rejected second binding, a `destroy()` call is ignored while the bound app is ready and not draining, because teardown contexts do not identify the app.

## Timer and drain

- One `setTimeout` targets the earliest due job and sleeps at most 60,000 ms.
- Each wake re-reads the wall clock. A per-job high-water mark only moves forward, which prevents refiring after a backward step.
- The drain budget is `max(0, min(drainTimeoutMs, remainingMs() - 500))`. A later call with a tighter budget shortens an active drain.

## Invariants

| Invariant | Test |
| --- | --- |
| `next()` is strictly increasing and symmetric with `previous()` | [`engine-properties`](./src/__tests__/engine-properties.test.ts) |
| v1 id derivation is frozen | [`occurrence-identity`](./src/__tests__/occurrence-identity.test.ts) |
| Timer, `tick()`, and `trigger()` yield the same id | [`scheduler-lifecycle`](./src/__tests__/scheduler-lifecycle.test.ts) |
| `setup()` starts no timer; `destroy()` returns before the core deadline | [`scheduler-lifecycle`](./src/__tests__/scheduler-lifecycle.test.ts) |
| Claim and dispatch failures never fall back to inline execution | [`scheduler-pipeline`](./src/__tests__/scheduler-pipeline.test.ts) |
| A handler only sees the tenant that was requested | [`scheduler-tenancy`](./src/__tests__/scheduler-tenancy.test.ts) |
| `inspect()` reads no clock and exposes no tenant ids | [`schedule-diagnostics`](./src/__tests__/schedule-diagnostics.test.ts) |

## Bounds

Cron input 256 characters, identifiers 128 characters, 128 cached zones with up to 512 sixteen-day offset chunks each, a nine-year search horizon, instants from 1900 to 9900, 100 explanation entries, and a 35-day claim TTL. Concurrency under `overlap: 'allow'` is unbounded.

## Failure and diagnostics

Handler, dispatch, and resolver errors propagate unchanged. `tick()` wraps failures in `SCHEDULE_TICK_FAILED`. Timer failures and drain timeouts go to `onEvent`, or to `console.error` without one. Tracing failures cannot skip, repeat, or mask a handler call. Doctor checks use the target `schedule:<job>`.

## Known gaps

- `TENANT_CONTEXT_KEY` is read dynamically from `@nextrush/stage-meta`. Releases without it get a private fallback symbol that `@nextrush/tenancy` cannot read.
- A resolved tenant with a `status` other than `'active'` or `'ok'` is treated as inactive.
- `execute()` accepts only full v1 envelopes.
- No cross-runtime conformance suite covers this package, and performance is unmeasured.

## Verification

```sh
pnpm --filter @nextrush/schedule build
pnpm --filter @nextrush/schedule typecheck
pnpm --filter @nextrush/schedule lint
pnpm --filter @nextrush/schedule test
pnpm --filter @nextrush/schedule exports:check
```
