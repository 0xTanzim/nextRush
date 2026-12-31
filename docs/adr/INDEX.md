# ADR Index — NextRush

Architecture Decision Records, numbered globally (`ADR-0001`, `ADR-0002`, …). Each ADR is a terse,
one-decision-per-file record. Files live in the subfolder of their primary group under `docs/adr/`,
mirroring the `docs/RFC/` layout, so the number stays a stable global identity while the folder is
where the record lives for browsing. Repository references and GitHub links use the grouped path.

## How the ADR system is organised

- ADR IDs remain globally sequential across the entire repository. A group never has its own number sequence.
- Every ADR declares exactly one `Primary group` in its metadata, lives in the matching `docs/adr/<group>/` folder, and appears once under that heading here. Optional secondary tags may help search across domains, but never create a second index entry or a second folder.
- Each decision appears once, under its primary group. Cross-domain relationships belong in the ADR `Related` field; do not duplicate rows across groups.
- Never renumber or delete an accepted ADR. A changed decision gets a new ADR that supersedes the old one; the old file stays for history.
- Before reserving a new ID, re-read this index on the target branch. The next expected ID in the current snapshot is **ADR-0052**; concurrent changes may reserve it first.
- The ADR file is the source of truth for status. If the index and an ADR disagree, fix the index — never edit an accepted ADR's meaning to match the index.

**Current catalogue:** 51 ADRs · 14 registered groups (12 with records) · IDs remain global.

**Writing a new ADR?** Copy [`TEMPLATE.md`](TEMPLATE.md) — the vNext format (metadata table with a
required `Primary group`, numbered sections, adoption progress, compliance/enforcement). The RFC
(`docs/RFC/`, grouped into physical subfolders) explores the change; the ADR preserves the accepted
decision.

## Group registry

Groups represent stable areas of engineering ownership, not individual features, RFCs or package
names. Choose the narrowest durable domain that owns the decision. Use `cross-cutting` only when no
single domain can reasonably own it; it is not a general-purpose miscellaneous bucket.

| Group | Use for | Current records |
| --- | --- | ---: |
| `class-runtime` | Decorators, class runtime, application graph, reflection, lifecycle and class-based execution | 5 |
| `request-data` | Request paths, context data, cookies, sessions, body parsing and request-scoped data structures | 6 |
| `runtime-adapters` | Runtime/platform adapters, transport, serverless, request execution, adapter parity and runtime hot paths | 20 |
| `framework-composition` | Extension model, framework composition and functional/class installation boundaries | 6 |
| `package-governance` | Package tiers, public-surface policy, export boundaries and package lifecycle/deprecation policy | 3 |
| `scaffolding` | Project generation, scaffolder contracts, generated environment and package-version resolution | 3 |
| `dev-tooling` | Developer CLI and framework development tooling | 2 |
| `ecosystem-interop` | Interoperability with external frameworks and ecosystems | 1 |
| `repo-tooling` | Repository-level compilers, linters, build and verification tooling | 1 |
| `release-process` | Release scope, deferrals and release-readiness decisions | 1 |
| `design-system` | Design tokens, visual identity and shared design-system architecture | 1 |
| `governance` | Cross-release product-call registers and maintainer sign-off governance records | 2 |
| `cross-cutting` | Decisions with no single primary engineering owner after review; not a miscellaneous bucket | 0 |
| `documentation` | Documentation architecture, information architecture and documentation governance | 0 |

> A group is a stable engineering domain, not a feature name or package name. Add a new group only
> after checking that an existing one cannot own the decision. Update this registry and the ADR
> template together when a group is approved.

`cross-cutting` and `documentation` are registered but currently hold no ADRs, so they have no
folder. Create the folder only when the first ADR is classified into the group.

---

## Status meanings

Use the status recorded in each ADR as the source of truth. The index mirrors it for quick scanning.

- **Proposed** — the decision is documented but has not received final approval.
- **Accepted** — the decision has been approved; implementation may be pending, partial or complete.
- **Accepted · Shipped** — the decision has been implemented and released. Do not infer this status from merged code alone; verify release evidence.
- **Rejected** — the proposal was considered and not adopted; retain the record when it explains an important decision.
- **Deferred** — the decision or proposal is intentionally postponed; record the condition for revisiting it.
- **Deprecated** — the decision is no longer recommended but remains historically relevant.
- **Superseded** — a newer ADR replaces the decision; link the replacement in the old ADR and preserve both records.

Do not mix decision status with implementation task progress. Use the governing RFC or project
tracker for implementation milestones.

## Creating and registering an ADR

1. Read this index and search existing ADRs before drafting; avoid duplicate or overlapping decisions.
2. Select one primary group from the registry. If no group fits, propose a new stable domain rather than creating a feature-specific group.
3. Copy [`TEMPLATE.md`](TEMPLATE.md) to `docs/adr/<primary-group>/ADR-NNNN-<kebab-title>.md` and reserve the next globally sequential ID on the target branch. The current snapshot ends at `ADR-0051`; the next expected ID is `ADR-0052`, subject to concurrent changes.
4. Record one coherent architectural decision. Split independently reversible decisions into separate ADRs and cross-link them.
5. Link the governing RFC when one exists. If no RFC exists, explain why the decision is sufficiently small, operational, or otherwise exempt under project governance.
6. Verify the decision, evidence, alternatives, consequences, compatibility impact and enforcement mechanism with the relevant owners.
7. Add exactly one row under the ADR's primary group and keep the status and title aligned with the ADR file.
8. Validate all links, IDs, group membership and index counts before merging.

A new group requires updating both this registry and the ADR template's group guidance. Do not add a
group merely because a new feature or package was introduced.

---

## Grouped decision records

The following sections mirror the folder layout. Each ADR file lives in its group folder under
`docs/adr/` and keeps its globally unique filename.

## `class-runtime`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0001](class-runtime/ADR-0001-decorator-dialect.md) | Commit to the legacy TypeScript decorator dialect (not TC39 Stage 3) | Accepted | — |
| [ADR-0003](class-runtime/ADR-0003-class-consolidation.md) | Class Runtime Consolidation (`@nextrush/class`) | Accepted · Shipped | `docs/RFC/class-runtime/007-class-consolidation.md` |
| [ADR-0004](class-runtime/ADR-0004-application-graph-reflection-boundary.md) | Immutable Application Graph & single reflection boundary | Accepted · Shipped | `docs/RFC/class-runtime/007-class-consolidation.md` (§ IR/runtime redesign) |
| [ADR-0012](class-runtime/ADR-0012-bounded-teardown-lifecycle.md) | Bounded, per-hook-isolated `Application.close()` teardown | Accepted · Shipped | `docs/RFC/class-runtime/022-bounded-teardown-lifecycle.md` |
| [ADR-0051](class-runtime/ADR-0051-composable-occurrence-engine-and-onserve-activation.md) | Composable occurrence engine with `onServe` activation and safe scheduling defaults | Accepted | `docs/RFC/class-runtime/065-portable-cron-scheduler.md` |

## `request-data`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0017](request-data/ADR-0017-canonical-request-path.md) | Canonical request-path ownership in `@nextrush/router` (`ctx.path`/`ctx.originalPath`, dot-segment rejection) | Accepted | `docs/RFC/request-data/029-canonical-request-path.md` |
| [ADR-0019](request-data/ADR-0019-context-bound-signatures.md) | Context-bound signature construction for signed cookies (name + issue time) | Accepted | `docs/RFC/request-data/031-context-bound-signatures.md` |
| [ADR-0020](request-data/ADR-0020-session-position.md) | `@nextrush/session`: documented position, implementation deferred to a future RFC | Accepted | `docs/RFC/class-runtime/032-session-position.md` |
| [ADR-0021](request-data/ADR-0021-fast-property-request-containers.md) | Fast-property request containers derived from a shared null-prototype base (`ctx.params`/`query`/`headers`) | Accepted · Shipped | — |
| [ADR-0025](request-data/ADR-0025-first-class-ctx-cookies-capability.md) | First-class `ctx.cookies` context capability (typed, always-present, actionable `CapabilityNotInitializedError`; `ctx.state.cookies` deprecated) | Accepted | `docs/RFC/request-data/034-cookies-first-class-context-capability.md` |
| [ADR-0036](request-data/ADR-0036-opt-in-lazy-body-parsing.md) | Opt-in lazy body parsing via a per-request deferred reader | Accepted | `docs/RFC/request-data/047-lazy-body-parsing.md` |

## `runtime-adapters`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0007](runtime-adapters/ADR-0007-serverless-adapter-and-enforced-contract.md) | Enforced adapter contract & serverless execution/event-format separation | Accepted | `docs/RFC/runtime-adapters/013-adapter-contract.md`, `docs/RFC/runtime-adapters/014-adapter-serverless.md` |
| [ADR-0010](runtime-adapters/ADR-0010-cross-runtime-parity-hardening.md) | Cross-runtime observable-parity hardening: per-cell real-runtime proof + Node timeout→504 & Bun/Deno graceful-shutdown convergence | Accepted | `docs/RFC/runtime-adapters/013-adapter-contract.md` |
| [ADR-0014](runtime-adapters/ADR-0014-adapter-nextjs-prepend-only.md) | `@nextrush/adapter-nextjs` — prepend-only Next.js App Router bridge | Accepted · Shipped | `docs/RFC/runtime-adapters/024-adapter-nextjs.md` |
| [ADR-0015](runtime-adapters/ADR-0015-defer-router-radix.md) | Defer `@nextrush/router-radix` on evidence-negative T017 | Accepted | `docs/RFC/runtime-adapters/015-router-radix.md` |
| [ADR-0016](runtime-adapters/ADR-0016-canonical-tls-shape.md) | Canonical nested TLS shape and ALPN-negotiated HTTP/2 for server adapters | Proposed | `docs/RFC/runtime-adapters/028-tls-transport-negotiation.md` |
| [ADR-0018](runtime-adapters/ADR-0018-typed-proxy-trust.md) | Typed proxy-trust boundary (`proxy: false \| number \| string[]`) replacing the boolean | Accepted | `docs/RFC/runtime-adapters/030-typed-proxy-trust.md` |
| [ADR-0028](runtime-adapters/ADR-0028-precompile-tiers-measured-evidence.md) | Precompile tiers ship only on measured evidence | Accepted | `docs/RFC/runtime-adapters/039-precompile-per-request-tax.md` |
| [ADR-0029](runtime-adapters/ADR-0029-runtime-scoped-budgets-deferred-aot.md) | Runtime-scoped budgets and deferred AOT | Accepted | `docs/RFC/runtime-adapters/040-resource-budgets-and-request-path-footprint.md` |
| [ADR-0030](runtime-adapters/ADR-0030-recorded-outgoing-response.md) | Recorded outgoing response model | Accepted · Shipped | `docs/RFC/runtime-adapters/041-recorded-response-model.md` |
| [ADR-0031](runtime-adapters/ADR-0031-web-native-body-read.md) | Native body reads for provable-length Web requests | Accepted | `docs/RFC/runtime-adapters/043-web-native-body-read.md` |
| [ADR-0032](runtime-adapters/ADR-0032-bun-request-path-trims.md) | Bun request-path trims — native drain accounting and thunk-free address resolution | Accepted | `docs/RFC/runtime-adapters/044-bun-request-path-trims.md` |
| [ADR-0033](runtime-adapters/ADR-0033-bun-request-hotpath-phase-1.md) | Bun request hot path — internal limited text reads, bounded timeout dispatch, one shared JSON read/parse tail | Accepted · Shipped | `docs/RFC/runtime-adapters/045-bun-request-hotpath-phase-1.md` |
| [ADR-0034](runtime-adapters/ADR-0034-json-media-type-and-response-construction.md) | One JSON media type, and a plain init record for the Web response | Accepted · Shipped | `docs/RFC/runtime-adapters/046-json-media-type-and-response-construction.md` |
| [ADR-0035](runtime-adapters/ADR-0035-shared-request-deadline.md) | One shared timer serves the request deadline | Accepted · Shipped | `docs/RFC/runtime-adapters/046-json-media-type-and-response-construction.md` |
| [ADR-0037](runtime-adapters/ADR-0037-nextjs-callable-handler-set.md) | Callable Next.js route-handler set with a shared engine per app and options | Accepted | `docs/RFC/runtime-adapters/049-nextjs-callable-handler.md` |
| [ADR-0038](runtime-adapters/ADR-0038-handler-return-settlement.md) | Settle a handler's returned value into the response through one shared table | Accepted | `docs/RFC/runtime-adapters/050-handler-return-settlement.md` |
| [ADR-0039](runtime-adapters/ADR-0039-vercel-serverless-adapter.md) | First-class Vercel Serverless Function adapter with dual-protocol invocation and standalone runner | Accepted | — |
| [ADR-0040](runtime-adapters/ADR-0040-http-query-method.md) | First-class HTTP `QUERY` method (RFC 10008), `@HttpQuery` separation, and conditional OpenAPI 3.2.0 upgrade | Accepted · Shipped | `docs/RFC/runtime-adapters/054-http-query-method.md` |
| [ADR-0041](runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md) | Multi-runtime telemetry, hybrid OTLP codec, and `@nextrush/timer` removal *(worker transport superseded)* | Accepted | `docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md` |
| [ADR-0048](runtime-adapters/ADR-0048-runtime-three-subpath-split-and-pure-stream.md) | Strict `@nextrush/runtime` Three-Subpath Split, Standalone Pure `@nextrush/stream`, Fetch Decoupling, and Immutable-After-Boot Core | Proposed · Not started | — (OpenSpec `v5-wave2-4-runtime-split-native-adapters-and-single-trie`; evolves RFC-013, RFC-040, RFC-041, RFC-060) |

## `framework-composition`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0002](framework-composition/ADR-0002-extension-model.md) | Extension Model (`Plugin` → `Extension`) | Accepted · Shipped | `docs/RFC/class-runtime/005-plugin-system.md` |
| [ADR-0009](framework-composition/ADR-0009-framework-composition-and-functional-install-boundary.md) | `framework-composition` capability & functional/class install boundary via optional peers | Accepted · Shipped | `docs/RFC/framework-composition/020-framework-composition-integrity.md` |
| [ADR-0042](framework-composition/ADR-0042-package-native-ax-architecture.md) | Package-native AX architecture, brand-matched leaf diagnostics, and split-core `./ax` subpaths | Accepted | `docs/RFC/framework-composition/057-ax-first-platform.md` |
| [ADR-0043](framework-composition/ADR-0043-execution-boundary-and-resource-ownership.md) | Execution boundary and resource ownership for off-thread work | Accepted | — (foundation boundary lock; no worker package ships) |
| [ADR-0047](framework-composition/ADR-0047-monotone-plan-builder-and-frozen-manifest.md) | Monotone `PlanBuilder`, closed `RouteMeta`, and frozen `@nextrush/core/manifest` | Accepted · Implemented | `docs/RFC/framework-composition/060-ir-platform-lock.md` |
| [ADR-0049](framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md) | Hexagonal `@nextrush/auth` boundary, `ctx.state[AUTH_CONTEXT_KEY]` slot, and `@nextrush/class` guard/AX parity | Accepted | `docs/RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md` |

## `package-governance`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0005](package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md) | Package tiers, sealed public surface & shim deprecation | Accepted | — |
| [ADR-0046](package-governance/ADR-0046-pure-type-only-types-package-and-domain-split.md) | Pure type-only `@nextrush/types` and domain-sovereign split of `@nextrush/shared` | Accepted · Implemented | `docs/RFC/framework-composition/060-ir-platform-lock.md` |
| [ADR-0050](package-governance/ADR-0050-five-layer-independent-package-architecture.md) | Five-layer independent package architecture and caret workspace ranges | Accepted · Implemented | — (OpenSpec `five-layer-independent-release-and-ci`) |

## `scaffolding`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0011](scaffolding/ADR-0011-project-scaffolding-version-resolution.md) | Per-package version resolution with a build-time fallback map for `create-nextrush` | Accepted · Shipped | `docs/RFC/scaffolding/021-project-scaffolding-capability.md` |
| [ADR-0023](scaffolding/ADR-0023-scaffolder-dx-environment-manifest-deno.md) | Scaffolder DX architecture — unified env config (`.env`/`.env.example`/`config` for all runtimes), declarative dependency manifest + single runtime policy, Deno `--env-file` parity | Accepted | `docs/RFC/scaffolding/021-project-scaffolding-capability.md` |
| [ADR-0024](scaffolding/ADR-0024-create-nextrush-strict-automation-contract.md) | `create-nextrush` strict automation contract — versioned JSON result/error schema (`schemaVersion` 1, stable codes + remediation), `--dry-run`/`--json`, explicit destructive `--overwrite` policy (never implied by `--yes`), non-zero `TARGET_DIRECTORY_NOT_EMPTY` | Accepted | `docs/RFC/scaffolding/021-project-scaffolding-capability.md` |

## `dev-tooling`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0008](dev-tooling/ADR-0008-dev-tooling-capability-and-verification-first.md) | `dev-tooling` capability & verification-first hardening of `@nextrush/dev` | Accepted | `docs/RFC/dev-tooling/019-dev-tooling-capability.md` |
| [ADR-0013](dev-tooling/ADR-0013-nextrush-cli-launcher-discoverability.md) | Thin `nextrush` CLI launcher on the meta-package for dev-toolkit discoverability | Accepted | `docs/RFC/framework-composition/020-framework-composition-integrity.md` (§21 addendum) |

## `ecosystem-interop`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0026](ecosystem-interop/ADR-0026-public-interop-tier.md) | Public `interop` package tier (stable, Node-shaped raw HTTP only) | Accepted | `docs/RFC/ecosystem-interop/035-express-bridge.md` |

## `repo-tooling`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0027](repo-tooling/ADR-0027-repo-linter-and-compiler-lockstep.md) | Repo linter is Oxlint; `typescript` ↔ `oxlint-tsgolint` version lockstep | Accepted · Shipped | `docs/RFC/repo-tooling/037-typescript-7-oxlint-migration.md` |

## `release-process`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0006](release-process/ADR-0006-deferred-1x-features.md) | Features deferred to 1.x (not 1.0 blockers) | Accepted | — |

## `design-system`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0022](design-system/ADR-0022-design-token-architecture-orange-identity.md) | Layered design-token architecture & orange `#F16913` identity (warm-paper/graphite), CI-enforced | Accepted · Shipped | — |

## `governance`

| ADR | Decision | Status | Governing RFC |
| --- | --- | --- | --- |
| [ADR-0044](governance/ADR-0044-v5-hardened-product-call-register.md) | V5 Hardened Product-Call Decision Register | Accepted (`v3`: Call 1 amended & Call 3 reconciled per `ADR-0048`) · `v2` implemented in source; `v3` Wave 2 & `@nextrush/testing` 2.0.0 unpublished | — |
| [ADR-0045](governance/ADR-0045-v6-next-major-deferral-and-gates.md) | V6 Next-Major Deferral and Prerequisite Evidence Gates | Proposed (Deferred — V5 Remains Canonical) | — |

## `cross-cutting`

_No ADRs are currently classified here._

## `documentation`

_No ADRs are currently classified here._

---

## Classification and maintenance notes

Primary-group assignments follow each ADR's recorded decision and governing RFC, not merely the RFC
folder name. A cross-domain ADR still belongs to the domain that owns the principal invariant or
public contract. Use `Related` references and secondary tags for adjacent domains rather than
duplicating an ADR in multiple sections.

- **ADR-0002 (`framework-composition`)** — its RFC is filed under `class-runtime/`, but the decision defines the framework extension/composition model; composition owns the invariant.
- **ADR-0020 (`request-data`)** — its RFC is filed under `class-runtime/`, but the decision is about a request-scoped state primitive. It is the sibling of the signed-cookie (ADR-0019) and `ctx.cookies` (ADR-0025) decisions, so `request-data` owns it.
- **ADR-0017 (`request-data`)** — the router owns canonicalization, but the decision publishes `ctx.path`/`ctx.originalPath` across every adapter; that contract is a request-data invariant.
- **ADR-0015 (`runtime-adapters`)** — a router-package deferral decided on adapter/runtime conformance and benchmark evidence; it stays with its RFC. Revisit the domain split if routing decisions accumulate their own durable group.
- **ADR-0005 / ADR-0022** — each owns a real durable domain (`package-governance`, `design-system`). They are not `cross-cutting`; that group stays empty rather than becoming a miscellaneous bucket.
- **ADR-0003 and ADR-0004** remain separate on purpose: ADR-0003 records the package-consolidation decision; ADR-0004 records the immutable application-graph and reflection-boundary decision. They share an RFC but are independently meaningful and independently revertible.

**Status reconciliation.** ADR-0017, ADR-0018, ADR-0019 and ADR-0020 were listed as `Proposed` in
earlier index snapshots while their own metadata reads `Accepted`; this index mirrors the ADR files.
Only ADR-0016, ADR-0045, and ADR-0048 are currently `Proposed` (with ADR-0045 explicitly marked
`Proposed (Deferred — V5 Remains Canonical)`). ADR-0044 became `Accepted` on 2026-12-25 with
decisions recorded and was amended in `v3` (`2026-12-28`) to align Call 1 and Call 3 with ADR-0048;
its implementation follow-ups are tracked in the ADR.

**RFC-link correction.** ADR-0023 previously pointed at the removed RFC-034/035/036 drafts. Its
governing RFC is RFC-021 (the scaffolder capability); the env-config/manifest/Deno-parity
decisions are recorded in the ADR itself.

The group counts are index-maintenance aids, not permanent targets. Update them whenever ADRs are
added, reclassified or superseded. Do not delete historical entries when their decisions are
superseded.

## Index maintenance checklist

- [ ] Re-read the index on the target branch and confirm the next global ID.
- [ ] Confirm each ADR appears exactly once.
- [ ] Confirm every linked file exists at its grouped path.
- [ ] Confirm every ADR declares a `Primary group` that exists in the registry.
- [ ] Confirm the index group, the ADR metadata and the file's folder all match.
- [ ] Confirm displayed status matches the ADR metadata.
- [ ] Confirm every governing RFC link exists, or the absence is justified.
- [ ] Confirm the group counts in the registry match the rows.
- [ ] Run `pnpm validate:doc-links` after any file move or rename.
- [ ] Keep all historical filenames and IDs unchanged.
