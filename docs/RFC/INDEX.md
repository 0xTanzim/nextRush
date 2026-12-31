# NextRush RFC Index

> **Request for Comments** · Architecture proposals, technical exploration and engineering decisions

The RFC collection is the durable record of **why a significant engineering change is proposed, which alternatives were considered, and what evidence supports the direction**. RFC numbers are globally assigned and stable; topic folders provide navigation, not a separate numbering sequence.

---

## At a glance

| | |
| --- | --- |
| **RFC identity** | Global, sequential IDs: `001`, `002`, `003`, … |
| **Organisation** | Topic-based folders |
| **Canonical template** | [`TEMPLATE.md`](TEMPLATE.md) |
| **Decision records** | [`docs/adr/`](../adr/INDEX.md) |
| **Engineering workflow** | `tdd-workflow.md` — RFC before implementation, where applicable |

**Core rule:** never renumber or delete a shipped RFC. If a proposal is replaced or a decision changes, create a new record and link it to the earlier RFC and relevant ADR. Preserve the old record as history.

## How this index is organised

Use the group that best describes the **primary engineering concern**. A proposal may affect several areas; keep one primary folder and cross-link related RFCs rather than duplicating the same RFC in multiple groups.

| Group | Scope | RFCs |
| --- | --- | ---: |
| [`class-runtime/`](class-runtime/) | Decorators, dependency injection, modules, extensions, request scope and lifecycle | 11 |
| [`request-data/`](request-data/) | Route metadata, validation, request bodies, cookies, logging and response data | 13 |
| [`runtime-adapters/`](runtime-adapters/) | Runtime/platform adapters, transport, serverless execution, routing and request-path performance | 22 |
| [`dev-tooling/`](dev-tooling/) | Shipped `@nextrush/dev` capabilities, developer workflows, loaders and diagnostics | 4 |
| [`framework-composition/`](framework-composition/) | Package composition, install boundaries, public naming and framework manifests | 7 |
| [`scaffolding/`](scaffolding/) | `create-nextrush`, generated projects, version resolution and generated-project guarantees | 1 |
| [`documentation/`](documentation/) | Documentation-site information architecture and content experience | 2 |
| [`ecosystem-interop/`](ecosystem-interop/) | Bridges to stable external execution contracts, without reversing dependency direction into core | 2 |
| [`repo-tooling/`](repo-tooling/) | Monorepo engineering tools, linting, formatting, type-checking and CI gates | 1 |
| [`release-process/`](release-process/) | Versioning, publishing and release strategy | 1 |

*Counts reflect the RFC entries currently listed below. Keep this table in sync when adding, moving or retiring an RFC.*

## Writing and registering an RFC

1. **Check existing work.** Search this index, related RFCs, ADRs, package architecture documents and relevant specifications before opening a new proposal.
2. **Choose the right record.** Use an RFC for substantial design exploration or a cross-cutting proposal. Use a smaller implementation task for routine changes that do not need a formal proposal. Record a durable architectural decision in an ADR when appropriate.
3. **Start from the canonical template.** Copy [`TEMPLATE.md`](TEMPLATE.md). Keep its section structure; do not create a one-off format.
4. **Reserve the next global number.** Check the target branch immediately before assigning an ID. Never allocate numbers independently inside topic folders.
5. **Choose one primary group.** Put the file in that group's folder. Link related RFCs and ADRs rather than creating duplicate records.
6. **Update this index.** Add the RFC exactly once, under its primary group, with its exact filename, title and current status.
7. **Keep the record current.** Update status and implementation evidence when the proposal changes. Do not treat approval as proof of implementation or release.

### RFC, ADR and implementation are different records

| Record | Answers | Owns |
| --- | --- | --- |
| **RFC** | What problem are we solving, what options exist, and what should we do? | Exploration, requirements, alternatives, evidence, risks and proposed work |
| **ADR** | What decision was made, and why? | The accepted architectural decision, rationale and consequences |
| **Implementation specification / task** | How will the approved work be executed? | Executable scope, tasks, dependencies, acceptance criteria and implementation progress |
| **Code, tests and CI** | What is actually implemented and verified? | Runtime behaviour and repeatable proof |

An RFC does not automatically require an ADR. Create an ADR when the outcome establishes a durable architectural decision worth preserving independently. Implementation tooling is intentionally separate: use the project's selected specification or task workflow rather than turning the RFC into an implementation tracker.

## Status guide

Statuses in this index are preserved from the individual RFCs. They describe different stages and levels of evidence, so read the RFC itself before assuming what has shipped.

| Status wording | Meaning |
| --- | --- |
| **Draft / Proposed** | The proposal is being formed or has not received a final decision. |
| **In Review** | The proposal is undergoing review. |
| **Approved** | The proposal has approval; this alone does not prove implementation or release. |
| **Accepted** | A decision has been recorded. Check the RFC and linked ADR for implementation state. |
| **Adopted** | The proposed direction or selected approach has been adopted; inspect the recorded gates and delivery evidence. |
| **Implemented** | The work is reported as implemented; check verification and release status separately. |
| **Shipped** | The change is reported as released. |
| **Rejected / Deferred** | The proposal or a specific option was not taken forward, or was postponed. The rationale remains useful historical context. |

Some historical entries use combined or milestone-specific wording such as `Approved / shipped`, `P0–P4 closed`, or `Accepted — P0–P2 shipped`. These are intentionally retained until the underlying RFC is reviewed and its status is reconciled with implementation evidence and any linked ADR. Do not normalise status labels based on guesswork.

---

## RFC catalogue

### Release process

**Scope:** Versioning, publishing and release strategy.

| # | RFC | Status |
| --- | --- | --- |
| 001 | [Hybrid Versioning & Release Strategy](release-process/001-hybrid-versioning.md) | Implemented |

### Request data

**Scope:** Route metadata, validation, request bodies, cookies, logging and response data.

| # | RFC | Status |
| --- | --- | --- |
| 002 | [Route Metadata System (OpenAPI as first renderer)](request-data/002-route-metadata.md) | Approved / shipped |
| 003 | [`@nextrush/stream` — unified response streaming](request-data/003-stream.md) | Shipped |
| 004 | [`@nextrush/validation` — Standard Schema request validation](request-data/004-validation.md) | Shipped — v5 adds `validated(ctx)` + `errorStatus` (#69, #70) |
| 017 | [`BodySource.buffer(limit?)` — cross-runtime body-size limit propagation](request-data/017-body-source-limit-propagation.md) | Accepted — shipped |
| 018 | [Response serialization strategy for `ctx.json` — keep `JSON.stringify` as the default](request-data/018-response-serialization.md) | Approved |
| 029 | [Canonical request-path ownership, dot-segment rejection, and `caseSensitive` default flip](request-data/029-canonical-request-path.md) | Approved — P0–P2 shipped, P3 decision-gated to a major; see ADR-0017 |
| 031 | [Context-bound signature construction for signed cookies](request-data/031-context-bound-signatures.md) | Draft — see ADR-0019 |
| 034 | [`@nextrush/cookies` — first-class `ctx.cookies` context capability](request-data/034-cookies-first-class-context-capability.md) | Accepted |
| 036 | [`@nextrush/logger` — public surface policy & `@nextrush/log` v0.3 migration](request-data/036-logger-log-v03-surface.md) | Approved (breaking) |
| 047 | [`@nextrush/body-parser` — opt-in lazy body parsing](request-data/047-lazy-body-parsing.md) | Implemented |
| 048 | [Response helper status argument](request-data/048-response-helper-status-argument.md) | Implemented |
| 053 | [`@nextrush/stream` v2 — edge-native delivery, pre-first-byte error semantics & streaming DX](request-data/053-stream-v2-edge-dx-and-semantics.md) | Draft |
| 061 | [`@nextrush/form-data` — Opt-in Streaming Multipart Parser](request-data/061-opt-in-streaming-multipart.md) | Draft |

### Class runtime

**Scope:** The `@nextrush/class` decorator, dependency-injection and module system, including extensions, ownership, request scope and lifecycle.

| # | RFC | Status |
| --- | --- | --- |
| 005 | [Extension Model (Plugin → Extension), Composition-First](class-runtime/005-plugin-system.md) | Shipped — see ADR-0002 |
| 006 | [Per-app DI container ownership & isolation](class-runtime/006-di-container-ownership.md) | Shipped (Option A) |
| 007 | [`@nextrush/class` runtime consolidation](class-runtime/007-class-consolidation.md) | Shipped — see ADR-0003, ADR-0004 |
| 008 | [Request-scoped dependency injection](class-runtime/008-request-scope.md) | Shipped |
| 009 | [Service lifecycle hooks (`OnInit`/`OnShutdown`)](class-runtime/009-lifecycle-hooks.md) | Shipped |
| 010 | [Interceptors](class-runtime/010-interceptors.md) | Shipped |
| 011 | [Exception filters](class-runtime/011-exception-filters.md) | Shipped |
| 012 | [Module system (`@Module` + `registerModule`)](class-runtime/012-modules.md) | Shipped |
| 022 | [`@nextrush/core` — Bounded, cancellation-aware teardown lifecycle](class-runtime/022-bounded-teardown-lifecycle.md) | Shipped — see ADR-0012 |
| 032 | [`@nextrush/session` position — what the framework owns and what it defers](class-runtime/032-session-position.md) | Draft — see ADR-0020, no code shipped |
| 065 | [`@nextrush/schedule` — Portable Cron and Occurrence Engine](class-runtime/065-portable-cron-scheduler.md) | Approved — M-01..M-03 in progress (see ADR-0051) |

### Runtime adapters

**Scope:** Platform adapters, transport, serverless execution, routing and request-path behaviour/performance.

| # | RFC | Status |
| --- | --- | --- |
| 013 | [Enforced adapter contract (`ServerAdapter`/`FetchAdapter`)](runtime-adapters/013-adapter-contract.md) | Shipped — see ADR-0007 |
| 014 | [`@nextrush/adapter-serverless`](runtime-adapters/014-adapter-serverless.md) | Shipped — see ADR-0007 |
| 015 | [`@nextrush/router-radix` (opt-in radix router)](runtime-adapters/015-router-radix.md) | Proposed — deferred, not built |
| 016 | [`@nextrush/websocket-edge` (edge-native WebSocket)](runtime-adapters/016-websocket-edge.md) | Proposed — design-only, not built |
| 024 | [`@nextrush/adapter-nextjs` — mount a NextRush app in a Next.js App Router route handler](runtime-adapters/024-adapter-nextjs.md) | Shipped — see ADR-0014 |
| 026 | [`ctx.runtime` honesty on `@nextrush/adapter-serverless` — add `ctx.platform`](runtime-adapters/026-serverless-ctx-runtime-honesty.md) | Draft — design-only, not built |
| 027 | [`@nextrush/adapter-serverless` — true drop-in GCF & Azure handlers](runtime-adapters/027-serverless-gcf-azure-drop-in-handlers.md) | Draft — design-only, not built |
| 028 | [TLS & negotiated transport for runtime adapters (Node TLS/HTTP2, Bun/Deno shape standardization)](runtime-adapters/028-tls-transport-negotiation.md) | In Review — design-only, not built |
| 030 | [Typed proxy-trust boundary for client-IP resolution (`proxy: false \| number \| string[]`)](runtime-adapters/030-typed-proxy-trust.md) | Draft — see ADR-0018 |
| 039 | [Precompile the per-request tax — registration-time work vs request-time work](runtime-adapters/039-precompile-per-request-tax.md) | Adopted — P0–P4 closed; P2 evidence-negative, P3 rejected by measurement |
| 040 | [Resource budgets and request-path footprint — measure first, gate AOT on evidence (AOT deferred)](runtime-adapters/040-resource-budgets-and-request-path-footprint.md) | Adopted — gates in use, P0–P4 closed; AOT deferred |
| 041 | [A recorded response model — one outgoing response both adapter families can rewrite](runtime-adapters/041-recorded-response-model.md) | Adopted — P1–P4 shipped, §14 gate measured |
| 042 | [Fixed-key JSON serialization — rejected by measurement](runtime-adapters/042-fixed-key-serializer-rejected.md) | Rejected — byte-identical prototype measured 4.4× slower than `JSON.stringify` |
| 043 | [Native body reads for provable-length Web requests](runtime-adapters/043-web-native-body-read.md) | Approved — measured Bun/Deno POST fast path, behaviour-neutral |
| 044 | [Bun request-path trims — native drain accounting and thunk-free address resolution](runtime-adapters/044-bun-request-path-trims.md) | Approved — accepted on allocation evidence; wire before/after inside the recorded spread |
| 045 | [Bun request hot path — Phase 1: native text body reads, cheaper timeout dispatch, flattened JSON parsing](runtime-adapters/045-bun-request-hotpath-phase-1.md) | Shipped — isolated JSON read 6.07 → 3.77 µs; full POST within run noise; ADR-0033 |
| 046 | [One JSON media type, and a plain init record for the Web response](runtime-adapters/046-json-media-type-and-response-construction.md) | Shipped — Deno GET −16.6% server CPU/req, POST −8.1%; no Bun/Node regression; ADR-0034 |
| 049 | [`@nextrush/adapter-nextjs` — callable-and-destructurable route-handler set, one shared engine per app + options](runtime-adapters/049-nextjs-callable-handler.md) | Approved |
| 050 | [Route handlers and class controllers settle their returned value into the response](runtime-adapters/050-handler-return-settlement.md) | Approved |
| 054 | [First-Class HTTP `QUERY` Method (RFC 10008) Support](runtime-adapters/054-http-query-method.md) | Implemented — see ADR-0040 |
| 055 | [Multi-Runtime Telemetry, OpenTelemetry & Sampled Profiling](runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md) | Approved — M-01..M-05 implemented, M-06 in progress (see ADR-0041) |
| 056 | [Unified `observe()` DX, DI `InstanceVisitor`, Dual-Paradigm Parity & Canonical Wide Events](runtime-adapters/056-unified-observe-dx-di-visitor-and-wide-events.md) | Approved — amends RFC-055 |

### Developer tooling

**Scope:** The shipped `@nextrush/dev` package and its developer-facing capabilities.

| # | RFC | Status |
| --- | --- | --- |
| 019 | [`@nextrush/dev` — the dev-tooling capability & verification-first hardening](dev-tooling/019-dev-tooling-capability.md) | Approved — see ADR-0008 |
| 023 | [`@nextrush/dev` — `nextrush doctor` project health diagnostics](dev-tooling/023-nextrush-doctor.md) | Draft — design-only, not built |
| 038 | [`@nextrush/dev` — dev runtime loader owned in-repo on `@swc/core`](dev-tooling/038-in-repo-dev-loader.md) | Shipped |
| 062 | [`@nextrush/testing` v2.0.0 — explicit `@nextrush/body-parser` opt-in](dev-tooling/062-testing-explicit-body-parser.md) | Implemented — ADR-0044 Call 5 |

### Framework composition

**Scope:** How NextRush packages compose into one installable framework.

| # | RFC | Status |
| --- | --- | --- |
| 020 | [Framework composition integrity — functional/class install boundary, surface naming, manifest discipline](framework-composition/020-framework-composition-integrity.md) | Shipped — see ADR-0009 |
| 057 | [NextRush AX-First Platform — Package-Native Framework Intelligence](framework-composition/057-ax-first-platform.md) | Approved — M-00 complete, M-01..M-10 in progress (see ADR-0042) |
| 058 | [Compiled Application IR, Unified Dispatch, and Adapter-Aware Lowering](framework-composition/058-unified-dispatch-compiled-route-tables.md) | In Review (v0.4) — clean-break & contracts folded in (`DEC-02`/`DEC-03`), M-00 starting |
| 059 | [Native Pipeline Segment Model, Required Router Compile Contract & Minimal IR Pass Manager](framework-composition/059-ir-pipeline-and-pass-manager.md) | Implemented (Waves 5A–5E) |
| 060 | [Core IR Platform Lock — StageEffects, Phase-Strict PassManager, Always-On IR Verification & AX Semantic Intelligence](framework-composition/060-ir-platform-lock.md) | Implemented |
| 063 | [Decoupled Multi-Tenant `@nextrush/auth` & `@nextrush/class` Guard/AX Parity](framework-composition/063-decoupled-auth-and-class-guard-parity.md) | Approved — Phase 0 in progress (see ADR-0049; §17 superseded by RFC-064) |
| 064 | [Day-Zero Multi-Tenant Architecture (`@nextrush/tenancy`), Hierarchical Scoped Roles, Class DI Parity, and Distributed ERP Propagation](framework-composition/064-multi-tenant-architecture.md) | Verified — Architecture Freeze v1.1 (supersedes RFC-063 §17; includes `@nextrush/auth` `0.3.0-beta.0` clean-break) |
| 064 | [`@nextrush/config` — Vendor-Agnostic, Layered, Secret-Safe Configuration](framework-composition/064-decoupled-config-and-secrets.md) | Approved — Implemented (#179; duplicate RFC number `064` pending renumber) |

### Scaffolding

**Scope:** The `create-nextrush` project-generation contract and generated-project guarantees.

| # | RFC | Status |
| --- | --- | --- |
| 021 | [`create-nextrush` — the project-scaffolding capability & per-package version resolution](scaffolding/021-project-scaffolding-capability.md) | Approved — see ADR-0011 (Shipped) |

### Documentation

**Scope:** Documentation-site information architecture and content experience.

| # | RFC | Status |
| --- | --- | --- |
| 025 | [Docs-site information architecture — split runtime, framework-integration, and deployment-platform axes](documentation/025-docs-ia-runtime-framework-platform-split.md) | Draft — P0/P1 (Next.js tutorial + reference page) built; P2/P3 not built |
| 033 | [Homepage Hero + Proof architecture — layered homepage composition (Hero communicates, Proof demonstrates)](documentation/033-homepage-hero-proof-architecture.md) | Proposed |

### Ecosystem interoperability

**Scope:** Adapting stable external execution contracts into NextRush without reversing the dependency direction into core.

| # | RFC | Status |
| --- | --- | --- |
| 035 | [Ecosystem interoperability — `@nextrush/express-bridge`](ecosystem-interop/035-express-bridge.md) | Shipped |
| 035 companion | [Compatibility surface report](ecosystem-interop/035-compatibility-surface-report.md) | P0 complete |

### Repository tooling

**Scope:** The monorepo's own engineering toolchain, distinct from the shipped `@nextrush/dev` package.

| # | RFC | Status |
| --- | --- | --- |
| 037 | [Repo toolchain — TypeScript 7 adoption via Oxlint (replace ESLint + typescript-eslint)](repo-tooling/037-typescript-7-oxlint-migration.md) | Shipped — [implementation plan](repo-tooling/037-typescript-7-oxlint-migration-plan.md) · [rule-mapping audit](repo-tooling/037-rule-mapping.md) |

---

## Historical notes

### RFC-005 — Plugin System

The RFC's own status line still reads "Draft / ready for approval" from its last revision, while [ADR-0002](../adr/framework-composition/ADR-0002-extension-model.md) records the proposed decision as **Accepted · Shipped**. Keep the RFC as the historical design exploration cited by the ADR; it is not a duplicate of the decision record and must not be deleted.

This is a known status mismatch. Reconcile it only by reviewing the RFC's history and implementation evidence—not by changing the index alone.

### RFC-015 — Router Radix

This proposal is intentionally deferred and does not commit the runtime to a radix router. It describes a possible future opt-in package, gated on an unconfirmed performance or migration driver. Preserve the proposal and its rationale; do not treat its presence in the catalogue as a commitment to build it.

### Numbering notes

No numbering gap exists at RFC-048 (`request-data/048-response-helper-status-argument.md`, Implemented). Check repository history and the target branch before assigning any new RFC number.

---

## Maintenance rules

- Add every RFC **once** under its primary group and keep the global number unchanged.
- Keep folder names, filenames, titles and links aligned with the actual repository.
- Update status only when the RFC itself and available implementation evidence support the change.
- Link related ADRs, implementation plans, specifications and verification evidence where they exist.
- When moving an RFC between groups, update its path and every known inbound link in the same change.
- Do not create a new group for a single proposal unless it represents a durable domain that will genuinely help future navigation.
- Keep this index concise enough to scan; put design detail in the RFC, not here.
