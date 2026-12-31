# ADR-0051 — Composable occurrence engine with `onServe` activation and safe scheduling defaults

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0051` |
| **Primary group** | `class-runtime` |
| **Secondary tags** | `lifecycle`, `framework-composition`, `runtime-adapters` |
| **Decision status** | `Accepted` |
| **Implementation status** | `In progress` |
| **Decision date** | `2026-12-31` |
| **Last updated** | `2026-12-31` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Independent scheduler architecture research` |
| **Governing RFC** | `docs/RFC/class-runtime/065-portable-cron-scheduler.md` |
| **OpenSpec change / capability** | `—` (to be added before release; touches `runtime-adapter-contract`, `graceful-shutdown`, `agent-experience`) |
| **Affected capabilities / features** | Scheduled jobs, extension lifecycle, extension diagnostics |
| **Affected packages** | `@nextrush/schedule` (new), `@nextrush/types`, `@nextrush/core`, `@nextrush/ax`, `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno` |
| **Compatibility impact** | `Additive` |
| **Decision confidence** | `Medium` — lifecycle facts are source-confirmed, but the engine has no production use yet |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0002`, `ADR-0003`, `ADR-0012`, `ADR-0042`, `ADR-0043`, `ADR-0050`, `RFC-007` |

---

## Adoption progress

**Overall:** `[░░░░░░░░░░░░░░░░░░░░]` **0% — 0 / 3 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| Occurrence engine composes through `claim`, `dispatch`, and `execute` with no broker code | Framework engineering | RFC-065 `M-03` | 🔄 In progress |
| `onServe` fires only for listening long-lived servers | Framework engineering | RFC-065 `M-01` | 🔄 In progress |
| Safety defaults are enforced by tests | Framework engineering | RFC-065 `M-03` | 🔄 In progress |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-31` | Project maintainer | Initial accepted decision | Maintainer approval of the RFC-065 design |

---

## 1. Executive Summary

**Situation:** NextRush needs first-party scheduled jobs, and its only extension startup hook also runs during inspection and cold starts.

**Decision:** We will ship `@nextrush/schedule` as an occurrence engine that composes with external brokers, activate background extensions through a separate `Extension.onServe?()` hook, and adopt conservative defaults for missed runs, ambiguous day fields, and retries.

**Why this option:** It gives every deployment the same calendar and identity while leaving durable execution to systems built for it, as ADR-0043 requires.

**Main cost / impact:** Production durability and retries need an external broker, and core gains one lifecycle hook.

**Use this decision when:** Designing or extending scheduled or other background work that attaches to an application.

**Do not use it when:** The need is a general job queue, a workflow engine, or CPU offloading.

---

## 2. Context and Problem Statement

### 2.1 Current state

At `0f93938b` there is no scheduler package. `Extension` offers `setup()` and `destroy?()`, and `setup()` runs inside `app.ready()` (`packages/types/src/extension.ts`, `packages/core/src/application.ts`).

### 2.2 Trigger and problem

- **Trigger:** Gap-checklist item `T046` and the maintainer's direction to compose with existing brokers.
- **Problem:** Applications lack a shared scheduling contract, and starting timers in `setup()` would run jobs inside tooling and fetch cold starts.
- **Cost of the current state:** Each application re-solves DST, lifecycle, and deduplication.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| Durable work belongs in external systems | Hard | ADR-0043 | Rules out a built-in broker |
| `ready()` runs outside serving | Hard | `E-01`, `E-02` | Requires a separate activation point |
| Runtime portability | Hard | `AGENTS.md` §4 | Web APIs only |
| Decorators live in `@nextrush/class` | Hard | RFC-007 §2 | Engine stays decorator-free |

### 2.4 Existing contracts and expectations

`setup()` runs at `ready()` in registration order (ADR-0002). Teardown is bounded and ordered (ADR-0012). `T046` previously expected start on `ready()`; RFC-065 revises that expectation.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope

- **In scope:** The engine and broker boundary, the activation lifecycle, and three safety defaults.
- **Out of scope:** Field-level API shapes, the `@Cron` decorator, and the future of `T045`.
- **Primary owner:** `@nextrush/schedule`; `@nextrush/core` for the hook.
- **Affected audiences:** Application developers, extension authors, adapter authors, operators.

### 3.2 Feature and capability list

| Feature / capability | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| Occurrence engine and seams | Planned | Add | `@nextrush/schedule` | RFC-065 §8.1 |
| `Extension.onServe?()` | Planned | Add | `@nextrush/types`, `@nextrush/core`, server adapters | RFC-065 §8.1.8 |
| Extension AX sweep | Planned | Add | `@nextrush/ax` | RFC-065 §8.1.8 |
| `setup()` / `destroy()` | Existing | Preserve | `@nextrush/core` | ADR-0002, ADR-0012 |

### 3.3 Explicitly unaffected areas

- Fetch adapters — they never invoke `onServe`.
- `DeadlineScheduler` — remains dedicated to request deadlines.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)

1. **Predictable firing** — no implicit, duplicate, or misplaced runs.
2. **Composition over duplication** — brokers own durability.
3. **Portability and zero lock-in** — one engine everywhere.
4. **Small surface** — few options and bounded behaviour.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-02` | Ambiguous day fields require `dayMatch` | Must | RFC-065 | Unit tests |
| `REQ-04` | Stable, broker-safe occurrence ID | Must | RFC-065 | Property tests |
| `REQ-05` | `claim`, `dispatch`, `execute` semantics | Must | RFC-065 | Integration tests |
| `REQ-07` | `onServe` only after a server listens | Must | RFC-065 | Adapter tests |
| `REQ-08` | Bounded timer and drain | Must | RFC-065 | Virtual clock tests |

### 4.3 Hard constraints and guardrails

- **Must preserve:** Existing `setup()`, `ready()`, and `destroy()` behaviour.
- **Must not introduce:** Durable state, vendor SDKs, or `node:*` in the engine.
- **Allowed trade-offs:** Dropping older missed runs; losing a claimed run on crash.
- **Non-negotiable gates:** Correctness, security, compatibility, runtime portability, and maintainability.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | `inspect --ir` calls `app.ready()` | Observed | `packages/dev/src/commands/app-ax.ts#ensureCompiled` | High; source inspection |
| `E-02` | Fetch boot calls `ready()` and `app.start()` | Observed | `packages/runtime/src/boot-gate.ts`, `packages/adapters/edge/src/adapter.ts` | High; source inspection |
| `E-03` | `serve()` returns early under AX capture | Observed | `packages/adapters/node/src/adapter.ts` | High; source inspection |
| `E-04` | Durable workflows are external; no framework auto-retry | Specified | ADR-0043 §8.3 | High |
| `E-05` | Teardown timeout blocks dependents | Observed | `packages/core/src/lifecycle.ts` | High; source inspection |
| `E-06` | Broker ID and deduplication limits | Assumption | RFC-065 §4.3 | From design research; not re-fetched |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| Function seams cover mainstream brokers | Each broker offers send and consume calls | Run recipes against real brokers | A major broker needs engine changes |
| An owned calendar engine is maintainable | The grammar is narrow | DST fixtures over time | Repeated DST defects |

### 5.2 Evidence gaps

- No production usage or runtime measurements — owner: project maintainer; decision impact: confidence stays `Medium`.

---

## 6. Options Considered

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| Composable occurrence engine | Engine plus `claim`/`dispatch` seams and `execute` | Chosen | Small, portable, broker-neutral | Needs a broker for durability |
| Broker replacement | Framework store with retries, leases, DLQ | Rejected | One dependency | Re-implements a broker |
| Vendor adapters | First-party wrapper per platform | Rejected | Less glue | Lock-in and churn |
| Do nothing | Users integrate cron libraries | Rejected | No framework cost | Repeated defects |

### 6.1 Options not evaluated in depth

- **Wrapping a third-party cron library** — an implementation fallback behind the same interface; it does not change this decision.

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Decision driver | Priority | Composable engine | Broker replacement | Do nothing |
| --- | --- | --- | --- | --- |
| Predictable firing | Must | Strong — one owned policy | Strong | Weak — varies per app |
| Composition | High | Strong — matches `E-04` | Weak — conflicts with `E-04` | Adequate |
| Portability | High | Strong — Web APIs only | Adequate — needs stores | Unknown |
| Small surface | Medium | Strong — three functions | Weak | Strong |

### 7.2 Quantitative comparison (when useful)

Not applicable — no measurements informed this decision.

### 7.3 Why the selected option wins

It is the only option that is strong on both predictability and composition. The accepted cost is that durable delivery depends on infrastructure the user supplies.

---

## 8. Decision and Rationale

### 8.1 Decision statement

**We will implement scheduling as a deterministic occurrence engine that composes with external infrastructure, starts only through `Extension.onServe?()` or an explicit call, and ships with conservative firing defaults.**

The three parts form one decision: the engine is only safe to embed in an application if it cannot start in the wrong process and cannot amplify failures by default.

### 8.2 Rationale

- **Primary reason:** Calendar, identity, and lifecycle are framework concerns; durable execution is not (`E-04`).
- **Why it fits the drivers:** §7.1.
- **Why the main alternative lost:** A broker replacement contradicts ADR-0043 and adds an operational product to maintain.

### 8.3 Contract of the decision

| Area | Required outcome | Explicit boundary / exception |
| --- | --- | --- |
| **(a) Dual-seam occurrence engine** | The engine computes occurrences with deterministic IDs. Two optional producer seams connect infrastructure: `claim` for atomic claim-once coordination and `dispatch` for broker handoff. `execute` consumes dispatched occurrences and rethrows failures. | No built-in store, broker, consensus, or vendor adapter. Inline delivery is at-most-once per process; with `dispatch` the broker's guarantee applies. Exactly-once is never promised. |
| **(b) `Extension.onServe?()` separation** | Optional hook, run once per lifecycle epoch after a Node, Bun, or Deno `serve()` listener is bound. `setup()` stays free of background side effects for such extensions. | Never on `ready()`, `app.start()`, `inspect`, `doctor`, AX capture, or fetch and serverless invocation. Drain finishes inside core's teardown budget. |
| **(c1) `missed: 'once'`** | After a delay, at most the latest missed occurrence runs. | `'skip'` is the only alternative. No backlog replay. |
| **(c2) Explicit `dayMatch`** | Restricting both day-of-month and day-of-week requires `dayMatch: 'any' \| 'all'`. | No implicit OR or AND. |
| **(c3) No built-in retries** | A failed inline run is reported once. | Retries, backoff, and DLQ are configured in the broker. |

### 8.4 Non-decisions

- `@Cron` decorator — future work in `@nextrush/class`.
- Whether any `@nextrush/queue` package is built — `T045`, project maintainer.

---

## 9. Architecture and System Impact

### 9.1 Before

All startup paths converged on `ready()` and `setup()`.

### 9.2 After

```mermaid
flowchart LR
  S["serve() listening"] --> H["onServe()"] --> E["occurrence engine"]
  X["external heartbeat"] --> E
  E --> C["claim?"] --> D["dispatch"] --> B["broker"] --> R["execute"] --> J["handler"]
  C --> J
```

### 9.3 Boundaries and ownership

| Component / package | Responsibility after decision | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `@nextrush/schedule` | Calendar, identity, lifecycle, tenant binding | L1 leaves | Brokers, `@nextrush/tenancy`, `@nextrush/observe` | Framework engineering |
| `@nextrush/core` | Dispatching `onServe` | Existing deps | `@nextrush/schedule` | Core maintainers |
| Server adapters | Signalling that a listener is bound | `@nextrush/core` | `@nextrush/schedule` | Adapter maintainers |

### 9.4 Interfaces, state and data flow

See RFC-065 §8. The scheduler instance owns all mutable state; the `Occurrence` v1 envelope is the only wire format.

### 9.5 Architecture invariants

- **Preserved:** ADR-0043 workload taxonomy; ADR-0012 teardown; ADR-0050 layering.
- **Changed:** None. `onServe` extends the lifecycle additively.
- **Introduced:** Background activation is separate from boot — enforced by core and adapter tests.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice

- **Selected approach:** Bitmask calendar with bounded jump search and one capped timer.
- **Expected time complexity:** Bounded search; `O(n)` per wake.
- **Expected space complexity:** `O(n)` registered jobs.
- **Input/workload shape:** Tens to hundreds of static jobs, off the request path.
- **Why it fits:** Large per-user populations stay in application storage.

### 10.2 Runtime and hardware considerations

| Dimension | Relevant conditions | Expected effect | Evidence / uncertainty |
| --- | --- | --- | --- |
| Runtime / engine | Node, Bun, Deno, Workers | Same engine; timer only on servers | `UNMEASURED` |
| Input bounds | 256-character expressions | Bounded parse work | Specified in RFC-065 |

### 10.3 Benchmark and profiling evidence

Not applicable — the decision rests on correctness and ownership, and makes no performance claim.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Impact | Compatibility classification | Evidence |
| --- | --- | --- | --- | --- |
| Public API / types | `Extension` | Add optional hook | Additive | `packages/types/src/extension.ts` |
| Runtime / platform | `serve()` | Notify after listen | Additive | RFC-065 §12 |
| Data / protocol | None | New v1 envelope | Additive | RFC-065 §8.1.4 |
| Dependencies | L1–L5 layering | One L3 package | Additive | ADR-0050 |

### 11.2 Legacy and deprecated paths

Not applicable — nothing is deprecated.

### 11.3 Migration plan

Not applicable — adoption is opt-in.

### 11.4 Versioning and mixed-version behaviour

- **SemVer / release impact:** Minor for touched packages; initial release for `@nextrush/schedule`.
- **Old consumer with new provider:** Unaffected.
- **New consumer with old provider:** An older core ignores `onServe`; detection is open in RFC-065 Q-03.
- **Mixed-version deployment:** `v: 1` ID derivation is frozen.
- **Data migration / deprecation period:** None.

### 11.5 Upgrade, downgrade, and rollback compatibility

Upgrades need no action. Before downgrading, drain queued envelopes.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences

- One scheduling contract from local development to managed brokers.
- Any extension can start background work safely and appear in AX output.

### Negative consequences / costs accepted

- Users supply a broker for durability and write a few lines of glue.
- Some crontab expressions copied from other systems need `dayMatch`.
- Maintainers own DST correctness.

### Neutral consequences

- `T046` now names `@nextrush/schedule` and `onServe()` activation.

### Follow-up work created

- OpenSpec change, governance registration, and docs — owner: project maintainer (RFC-065 `M-04`).

### Technical debt accepted

- A small in-repo SHA-256 for synchronous IDs — owner: framework engineering; revisit if a synchronous platform digest becomes universal.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Duplicate runs across replicas | No `claim` or `dispatch` | Med | High | Doctor check | Add a seam | App owner |
| Jobs never start | Host bypasses `serve()` | Low | High | Missing runs | Explicit `start()` | Host author |
| Scope creep toward a broker | Feature requests | Med | Med | Review | RFC-065 §6.2 inclusion test | Project maintainer |
| Blocked shutdown | Handler ignores abort | Med | Med | `SCHEDULE_DRAIN_TIMEOUT` | Return before deadline (`E-05`) | Framework engineering |

### 13.1 Failure behaviour

- **Partial failure:** `tick()` settles all jobs, then reports.
- **Timeout / cancellation:** Cooperative `AbortSignal`.
- **Retry / idempotency:** Stable IDs; handlers enforce idempotency.
- **Resource exhaustion:** Fixed bounds; no internal queue.
- **Data corruption / loss:** In-flight inline runs are lost on crash.

### 13.2 Residual risk

Duplicate or lost runs remain possible at crash boundaries. Application owners carry this through idempotent handlers.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| Cron input | Resource exhaustion | Length cap, single-pass parser | Fuzz properties | Over-frequent user schedules |
| Broker envelope | Forgery, prototype pollution | Strict validation, recomputed ID | Adversarial tests | ID is not authentication |
| Tenant data | Cross-tenant execution | Fresh resolution and state per run | Isolation tests | Resolver correctness |
| Trigger endpoint | Unauthenticated invocation | No auto-mounted routes | Review | App must authenticate |

- **Sensitive data:** Envelopes carry identifiers only; IDs and snapshots omit tenant IDs.
- **Trust assumptions:** Broker access is controlled by the operator.
- **Least privilege:** Handlers receive a run object, not the app.
- **Supply-chain / dependency impact:** No third-party runtime dependencies.

---

## 15. Observability and Operational Readiness

| Signal / diagnostic | What it tells us | Source / owner | Alert or review condition | Privacy / cardinality guard |
| --- | --- | --- | --- | --- |
| `onEvent` | Outcomes and failures | `@nextrush/schedule` | Repeated failures | Job name labels |
| Doctor checks | Risky configuration | `@nextrush/ax` | Before deploy | No tenant IDs |
| `runBackground` spans | Run latency and errors | `@nextrush/observe` | Operator-defined | Job name only |

- **Health / readiness impact:** None.
- **Debuggability:** `inspect()` and `explain()`.
- **Operational owner:** Application operator.
- **Release monitoring window:** Not prescribed.
- **Telemetry cost / noise:** Proportional to run count.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Speculative generality | Yes | Avoided | Store abstractions grow | Function seams |
| Unbounded work | Yes | Avoided | Catch-up storms | `missed: 'once'` |
| Hidden side effects | Yes | Avoided | Jobs in tooling | `onServe` |
| Excessive coupling | Yes | Avoided | Vendor lock-in | No SDKs |
| Unsafe retry | Yes | Avoided | Amplified side effects | Broker-owned retries |

### 16.1 Accepted design smells or compromises

- **Concern:** Hand-rolled SHA-256.
- **Why accepted:** `explain()` is synchronous.
- **Containment:** Identity only; compared against `crypto.subtle` in tests.
- **Owner and removal trigger:** See §12.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-04`, `REQ-05` | Property and integration tests | RFC-065 §8.1.4–§8.1.5 hold | `packages/extensions/schedule` | 🔄 In progress |
| `REQ-07` | Core and adapter tests | Hook counts per RFC-065 §8.1.8 | `packages/core`, `packages/adapters` | 🔄 In progress |
| `REQ-02`, `REQ-08` | Unit tests | Defaults in §8.3 (c) hold | `packages/extensions/schedule` | 🔄 In progress |

### 17.2 Required regression and compatibility guards

- `ready()` and fetch invocation never call `onServe`.
- Golden vectors for `Occurrence.id`.
- Unchanged `modelHash` without extension providers.

### 17.3 Adoption / completion criteria

1. The engine passes its seam and identity tests and has no broker dependency.
2. `onServe` lifecycle tests pass on Node, Bun, and Deno.
3. Tests pin `missed: 'once'`, required `dayMatch`, and single execution on failure.

### 17.4 Verification commands and environment

```sh
pnpm --filter @nextrush/core test
pnpm --filter @nextrush/ax test
pnpm --filter @nextrush/adapter-node test
pnpm validate:v5-invariants
pnpm validate:architecture-boundaries
```

Run `pnpm --filter @nextrush/schedule test` once the package is merged. Expected result is exit 0 on Node `>= 24`; evidence owner is the project maintainer.

---

## 18. Agent Experience (AX) and Developer Experience (DX)

### 18.1 AX assessment

| AX dimension | Decision impact | Required support / contract | How it is verified |
| --- | --- | --- | --- |
| Discoverability | Jobs visible to tooling | `[INSPECT_PROVIDER]` | AX tests |
| Understandability | Explicit policies | `explain()` | Unit tests |
| Actionability | Coded errors | `ScheduleError` with `fix` | `validate:ax-errors` |
| Observability | Run outcomes | `onEvent` | Unit tests |
| Verifiability | Deterministic time | Testing subpath | Package tests |
| Security | No implicit exposure | No auto routes | Review |
| Recoverability | Safe replay | Stable IDs | Integration tests |

### 18.2 Human developer experience

One `createSchedule()` entry and short recipes per platform (RFC-065 §8.7). No migration for existing apps.

### 18.3 Safe agent workflow

Read RFC-065 before changing behaviour. Changing ID derivation, activation rules, or the §8.3 defaults requires maintainer approval and a new ADR.

---

## 19. Implementation Handoff and Rollout

### 19.1 Ownership and affected artifacts

Tracked in RFC-065 §15.

### 19.2 Rollout and adoption strategy

Direct opt-in release through Changesets, with the hook available no later than the package.

### 19.3 Rollback / recovery

See RFC-065 §16.

---

## 20. Review Triggers and Revisit Conditions

| Revisit trigger | Signal / threshold | Review owner | Possible response |
| --- | --- | --- | --- |
| Sustained demand for a built-in durable queue | `T045` reopened with evidence | Project maintainer | Amend via new ADR |
| Another long-lived host type appears | New `ServerAdapter` | Adapter maintainers | Reaffirm and extend |
| Recurring DST defects | Repeated fixes in the engine | Project maintainer | Replace engine internals |

- **Next review date:** `N/A — event-driven review`
- **Decision expiry:** `None`

---

## 21. Related Decisions and References

### 21.1 Related records

- **Governing RFC:** [RFC-065](../../RFC/class-runtime/065-portable-cron-scheduler.md)
- **Related ADRs:** constrained by [ADR-0043](../framework-composition/ADR-0043-execution-boundary-and-resource-ownership.md), [ADR-0012](ADR-0012-bounded-teardown-lifecycle.md), [ADR-0003](ADR-0003-class-consolidation.md), and [ADR-0050](../package-governance/ADR-0050-five-layer-independent-package-architecture.md); extends [ADR-0002](../framework-composition/ADR-0002-extension-model.md) and [ADR-0042](../framework-composition/ADR-0042-package-native-ax-architecture.md).
- **Audit:** [Gap checklist](../../audits/03-gap-checklist.md) `T045`, `T046`.

### 21.2 Implementation evidence

- **Source:** `packages/types/src/extension.ts`, `packages/core/src/application.ts`, `packages/ax/src/model.ts`.
- **Tests, benchmarks, public documentation:** Pending implementation.
- **External standards / vendor docs:** RFC-065 §20.

---

## 22. Decision Record Checklist

- [x] One coherent decision with context, scope, drivers, and evidence classes.
- [x] Alternatives, trade-offs, risks, security, and compatibility assessed.
- [x] Verification criteria and AX impact recorded.
- [x] Next global ID checked; valid group; registered in `docs/adr/INDEX.md`.
- [x] Decision owner named and approval recorded.
- [x] Adoption progress matches §17.
