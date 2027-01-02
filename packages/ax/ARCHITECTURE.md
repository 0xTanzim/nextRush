# @nextrush/ax — Architecture

Standalone Agent Experience (AX) engine extracted from `@nextrush/core` so core stays focused on the request pipeline while AX inspection, diagnostics, tracing, and benchmarking remain optional and tree-shakeable.

`nextrush/ax` is a peer-guarded re-export facade over `@nextrush/ax`. `@nextrush/core` never depends on `@nextrush/ax`.

## Core Modules

| Module | Responsibility |
| --- | --- |
| `model.ts` | Compiles/introspects `Application`, builds `nextrush.model.v1`, computes 6 SHA-256 hashes, manages `WeakMap` sealed-model cache. |
| `semantic-projection.ts` | Canonical IR projection and prototype-safe `canonicalJson()` (uses `isForbiddenProtoKey`). |
| `model-hash.ts` | SHA-256 hashing over semantic and plan projections. |
| `explain-pattern.ts` | `matchExplainPattern()` and segment-safe `matchesPathPrefix()`. |
| `queries.ts` | `tree`, `inspect`, `middleware`, `context`, `doctor` (grouped/ratchet), `explain`. |
| `security-analyzer.ts` | Static compile-time policy checks (`state: 'inferred'`), including `NR_SEC_AUTH_BEFORE_TENANCY` via L1 `isTenancyStage()`. |
| `matrix.ts` | Route security posture matrix (`nextrush.matrix.v1`), additive `tenantScoped` flag/count, segment-safe scope filter, wildcard mutation tracking, escaped Markdown output. |
| `compiled-ir.ts` | Compiler IR diagnostics (`nextrush.compiler-report.v1`) using verified projected effects. |
| `diff.ts` | Structural model diff (`nextrush.model-diff.v1`). |
| `runtime.ts` | `trace`, `batch`, `snapshot`, `createReceipt`, `withOverrides` with default JSON body redaction via `@nextrush/http-codec/redact` and explicit `traceMode`. |
| `trace-pass.ts` | Single-engine `createAxTracePass` reusing `@nextrush/http-codec/redact`. |
| `benchmark*.ts` | Closed-loop statistical harness, R-7/Tukey/Welch stats, validation, comparison. Latency reservoirs exclude errored/timed-out requests. |
| `capabilities.ts` | `CAPABILITIES` catalog (`pkg: '@nextrush/ax'`). |

## Architecture Diagram

```mermaid
flowchart TD
  CLI["@nextrush/dev CLI (ax-*)"] --> AX["@nextrush/ax"]
  Facade["nextrush/ax (peer guard)"] --> AX
  AX --> Redact["@nextrush/http-codec/redact"]
  AX --> Core["@nextrush/core (compile / introspect)"]
  AX --> Stage["@nextrush/stage & @nextrush/stage-meta"]
  AX --> Runtime["@nextrush/runtime/web (no node:* imports)"]
```

## Boundaries

- **Web-portable:** `packages/ax/dist/index.js` contains zero `node:*` imports.
- **Shared redaction leaf:** Header and JSON body redaction delegate to `@nextrush/http-codec/redact` (shared with `@nextrush/dev` `ax-gate.ts`).
- **Closed-loop benchmark scope:** `benchmark()` measures closed-loop in-process or loopback throughput for regression gating; open-loop arrival-rate (`--rps`) load testing belongs outside this engine (e.g. `apps/benchmark` with `wrk`/`oha`).
