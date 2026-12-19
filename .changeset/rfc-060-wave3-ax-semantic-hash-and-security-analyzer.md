---
'@nextrush/types': minor
'@nextrush/core': minor
'@nextrush/ax': minor
'nextrush': minor
'@nextrush/dev': minor
---

Lock the compiled IR as a platform contract and rebuild AX intelligence on deterministic semantics (RFC-060 Wave 3):

- **IR semantics and enforcement (`@nextrush/types`, `@nextrush/core`)**: Middleware now declares the security effect it performs through a 7-bit `StageEffects` mask (`PARSES_IDENTITY`, `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `VALIDATES_INPUT`, `RATE_LIMITS`, `HARDENS_HTTP`, `READS_BODY`) tagged with `tagStageEffects`, and routes declare `RouteAuthPolicy` (`public | authenticated | authorized | webhook-hmac`). IR passes register through `Application.addIrPass` and run in a phase-strict pipeline: `transform` passes may rewrite the IR, `analyze` passes receive a structurally frozen IR. `verifyIR` now runs always-on before the dispatch plan is built, enforcing `IR-INV-01..11` and failing closed if stage effects shrink or a route's auth policy weakens.
- **Semantic hashing and diagnostics (`@nextrush/ax`, `nextrush`)**: One pure `toSemanticProjection(ir)` and one `canonicalJson` replace per-consumer canonicalizers. `computeSemanticHash`, `computePlanHash` and `computeRouteSemanticHash` derive SHA-256 digests from that projection using a Web-portable, dependency-free synchronous SHA-256 (no `node:crypto`), so the same application hashes identically on Node, Bun, Deno and `workerd`. Compiled apps expose `CompiledApp.diagnostics`, and `IR_COMPILER_VERSION` is carried in the versioned `nextrush.compiler-report.v1` report. The middleware-name security heuristic is gone; `analyzeSecurityPolicy` reads declared effects under `strict-api`, `public-webhook` or `internal-service` profiles and reports unknown posture as `unknown` instead of guessing.
- **Snapshots (`@nextrush/dev`)**: `nextrush snapshot` now writes a SHA-256 v2 envelope and `nextrush diff` classifies each change as `breaking`, `security-weakened`, `perf-tier-regression` or `non-breaking`.

**Migration:** snapshots written before this release use the legacy FNV-1a format and are rejected with `NR_SNAPSHOT_UNSUPPORTED_VERSION` rather than silently mixed with new semantics. Regenerate once with `nextrush snapshot <entry> > <file>`. Tag any security middleware that is not from a built-in package with `tagStageEffects(fn, StageEffects.…)`, and declare intentional opt-outs with `{ authPolicy: 'public' }` or `{ authPolicy: 'webhook-hmac' }`.
