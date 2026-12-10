# Design

## Context

At commit `ec6711ac`, NextRush provides `NextRushError` (`nextrush.error.v1`), `observe.doctor()` (`nextrush.doctor.v1`), `nextrush.agent-report.v2`, `buildApplicationInspection()` (`@nextrush/class`), `ROUTE_METADATA` (`@nextrush/router` + `@nextrush/validation`), and `SECURITY_AUDIT` (`@nextrush/core`), but lacks a unified cross-package AX architecture:

1. `@nextrush/router`, `@nextrush/di`, and `@nextrush/core` expose only `.` root barrels; `Application.route()` converts mounted routers into middleware via `mountRouterToStack()` without retaining the mount graph, and `Router.mount()` flattens sub-routers via `copyRoutes()`.
2. 190 bare `Error`/`TypeError`/`RangeError` throws across 25 packages, 5 empty `catch {}` blocks, and 40 `String(err)` calls bypass `nextrush.error.v1` and crash-proof `describeThrown()`.
3. `writeDefaultErrorResponse()`, `errorHandler()`, and `notFoundHandler()` omit `schema: 'nextrush.error.v1'` for plain errors and 404s.
4. `packages/dev/src/commands/inspect.ts` rejects functional `createApp()` instances and offers no server-less `request`, `trace`, `explain`, `batch`, `diff`, or `check` receipt commands.

Full architectural rationale and options analysis are recorded in `docs/RFC/framework-composition/057-ax-first-platform.md` (`RFC-057`) and `docs/adr/framework-composition/ADR-0042-package-native-ax-architecture.md` (`ADR-0042`).

## Goals / Non-Goals

**Goals:**
- Deliver package-native AX (`@nextrush/router/ax`, `@nextrush/di/ax`, `@nextrush/core/ax`, `nextrush/ax`, plus per-package `agent-manifest.json`) that works with zero `@nextrush/dev` CLI, zero `nextrush` meta-package requirement for leaf installs, and zero external network access.
- Maintain zero unimported AX bundle bytes on default `.` imports and no hot-path throughput regression outside baseline distribution spread (`pnpm bench:dev` + `pnpm validate:bundle-size`).
- Enforce three isolated trust surfaces: `dev` (local read + in-memory execution), `ci` (ephemeral gated `nextrush.receipt.v1`), and `ops` (read-only, auth-gated, redacted operator diagnostics).
- Guarantee behavioural equivalence between `trace()` and production `composePipeline()` dispatch while detecting microtask-safe unawaited `next()`, double responses, and hanging middleware.

**Non-Goals:**
- MCP server adapter (`nextrush mcp` / `/_nextrush/mcp`), `AX-Serve` user-app agent-manifest middleware, static TypeScript call-graph impact analysis, and automated AST source-code patching (all deferred to Future Horizon).
- Guaranteeing zero LLM hallucinations (probabilistic models remain outside framework control; NextRush guarantees zero fabricated framework facts, explicit `declared | observed | inferred | unknown` epistemic states, and honest `PASS | FAIL | NOT_RUN | SKIPPED` receipts).

## Decisions

1. **Cross-Package Brand & Provider Protocol in `@nextrush/types`:**
   - Export `NEXTRUSH_ERROR_BRAND = Symbol.for('nextrush.error.v1')`, `MIDDLEWARE_META = Symbol.for('nextrush.middleware.meta')`, `INSPECT_PROVIDER = Symbol.for('nextrush.inspect.provider')`, `DOCTOR_PROVIDER = Symbol.for('nextrush.doctor.provider')`, and `AX_CAPTURE = Symbol.for('nextrush.ax.capture')` alongside existing runtime symbols (`ROUTE_METADATA`, `SECURITY_AUDIT`, `MIDDLEWARE_NAME_KEY`) in `@nextrush/types`.
   - Allows `@nextrush/router` and `@nextrush/di` to remain zero-extra-dependency leaves (`@nextrush/types` only) while emitting brand-matched `NextRushDiagnosticError` instances immune to dual-package `instanceof` splits.
2. **Split-Core Tree-Shakeable `./ax` Subpaths & Cold Registration Ledgers:**
   - Capture structural records (`RouterMountRecord`, `RouteGroupRecord`, `RouteRegistrationRecord`, `MiddlewareRegistrationRecord`) at startup *before* `copyRoutes()` or `mountRouterToStack()` flattens them. Opaque third-party middleware/routers are recorded with `state: 'unknown'`.
   - Keep `buildApplicationModel()`, `tree()`, `inspect()`, `middleware()`, `doctor()`, `explain()`, `context()`, `trace()`, `withOverrides()`, `batch()`, `snapshot()`, and `createReceipt()` strictly inside `./ax` subpaths (`"sideEffects": false`) so production bundles importing `.` incur zero AX engine bytes.
3. **Single-Engine `composePipeline(..., traceObserver?)`:**
   - When `traceObserver === undefined` (production), return the existing unrolled hot-path runners (`len 0/1/2/3/N`) with zero added branches or closures.
   - When `traceObserver` is supplied (cold `trace()`), execute the exact same dispatch rules while recording hops, 400/401/403/404/405 root causes, default secret-header redaction, stream/SSE bounds (`maxEvents`, `timeoutMs`, `maxBodyBytes`), and tail-call-safe unawaited `next()` detection (`ret === nextPromise` check + wrapped continuation marker).
4. **Slim Throw Sites + Cold `@nextrush/errors/catalog` Hydration & Dual-Channel Prod Errors:**
   - Avoid bundling 190 remediation prose entries into hot edge bundles: runtime throws carry compact `code`, `status`, and short message; rich `fix`/`hint`/`docs`/`migrations` live in `@nextrush/errors/catalog` and `errors.json`.
   - Production HTTP `5xx` fails closed (`Internal Server Error`) while `toOperatorErrorRecord()` emits redacted diagnostics (`fingerprint`, `stage`, `routePattern`, `causeChain`, `reproStub` with explicit `replayability`) to `app.logger.error` and auth-gated `/_nextrush/agent-report`.
5. **Four Independent Canonicalized Hashes:**
   - Split model hashing into `apiHash` (public routes, methods, `ROUTE_METADATA` schemas), `topologyHash` (mounts, middleware order, DI graph), `securityHash` (`SECURITY_AUDIT` posture), and `modelHash` so internal refactors never trigger false API contract alarms.
6. **`stdout`-Isolated Always-JSON CLI & Split `src/app.ts` Scaffolding:**
   - `create-nextrush` separates side-effect-free `src/app.ts` from `src/index.ts` (`serve(app)`), while `@nextrush/dev` intercepts `process.stdout.write` during entry loading/execution, uses `AX_CAPTURE` as legacy fallback, avoids `stdout.isTTY` auto-switching (PTY-safe JSON default, `--plain` opt-out), and builds `nextrush.project.v1` strictly inside `@nextrush/dev` (keeping `node:fs` out of portable core).

## Risks / Trade-offs

- **[Risk] Strict `toEqual` tests on plain 404/error JSON bodies:** Adding `schema: 'nextrush.error.v1'` to `notFoundHandler()` and plain errors is additive on the wire, but existing tests asserting exact object keys may fail → **Mitigation:** Audit and update exact-key assertions in Wave 3 and document the additive field in release notes.
- **[Risk] Arbitrary `GET` handlers mutating state during snapshots:** `GET` endpoints in user code can write audit logs or fail without a live DB → **Mitigation:** `snapshot()` defaults to explicit scenario / schema-stub generation and requires explicit `probeGet: true` (`--probe-get`) opt-in for live `GET` probing.
- **[Risk] Scope gravity across 10 waves:** Building all tooling before measuring agent lift risks token drag → **Mitigation:** Record Wave 0 bare AX eval baseline first, enforce a hard **Milestone 1 Checkpoint after Wave 6**, and verify 5 isolated `pnpm pack` `.tgz` tarball fixtures outside the monorepo.
