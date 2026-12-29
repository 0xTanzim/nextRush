# Proposal

## Why

Dogfooding NextRush while upgrading a production-shaped TypeScript monorepo (`school-os-platform/packages/server`, from `nextrush@4.1.0` to `4.4.0` with `@nextrush/validation@1.1.2` and `arktype@3.0.11`) surfaced eight concrete defects, contract disconnects, and release-hygiene gaps — several of which remain broken in the current local v5 source tree (`/home/tanzim/project/framework/nextrush`). Consumers using ArkType, pairing `requestId()` with `logger()`, remapping validation status codes to `422`, handling domain errors or custom 404 envelopes, or upgrading companion packages piecemeal are currently forced to maintain local workarounds and casts. Fixing these at the framework boundary before publishing v5 removes those workarounds for every consumer.

### Evidence summary (verified against current local source)

| Label | Finding | Evidence |
|---|---|---|
| **SOURCE** | `@nextrush/timer` is already hard-removed from the local v5 workspace (`packages/middleware/timer/` absent; replaced by `responseTime()` / `serverTiming()` in `@nextrush/telemetry` / `@nextrush/observe@1.0.0`). | `docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md` (`OQ-04`), `packages/core/CHANGELOG.md:28` (PR #83, commit `806a84b`). |
| **OBSERVED** (consumer report) | npm still serves `@nextrush/timer@1.0.2` pinned to `@nextrush/types@^4.1.0`, pulling a nested `@nextrush/types@4.1.0` into consumer lockfiles. | `school-os-platform/docs/nextrush-dogfooding-issues.md` §1. npm registry deprecation status is **UNKNOWN** from offline inspection. |
| **SOURCE** | Local `@nextrush/schema` (`packages/schema/src/index.ts:55`) already accepts callable function schemas (`typeof value !== 'function'`), and `packages/middleware/validation/src/validate.ts:395-443` delegates to it. | `packages/schema/src/index.ts:51-94`, `packages/middleware/validation/src/validate.ts:395-443`. |
| **SOURCE** | Zero packages in the NextRush monorepo install `arktype` (even as a `devDependency`). `packages/middleware/validation/package.json:38-42` only installs `zod`; `packages/middleware/validation/src/__tests__/zod-v4-and-multi-vendor-conformance.test.ts:64-74`, `packages/schema/src/__tests__/standard-schema.test.ts:14`, `packages/ax/src/__tests__/semantic-projection-and-hash.test.ts:987`, and `packages/nextrush/src/__tests__/schema-agnostic-runtime-conformance.test.ts:57` all simulate ArkType with mock objects and `as unknown as StandardSchemaV1<...>` casts, even though `packages/middleware/validation/README.md:230` documents `import { type } from 'arktype'`. | Workspace `rg "arktype"` and `packages/middleware/validation/package.json`. |
| **SOURCE** | Local `packages/middleware/validation/package.json:3` is still version `1.1.2` — the same version reported on npm without the callable-schema fix. | `packages/middleware/validation/package.json:3`, `school-os-platform/docs/nextrush-dogfooding-issues.md` §2. |
| **SOURCE** | `@nextrush/request-id` writes the generated/accepted ID to `ctx.state[stateKey]` (default `'requestId'`) and the response header `X-Request-Id`, never mutating incoming request headers. Both `logger()` and `attachLogger()` in `@nextrush/logger@2.0.1` call `getCorrelationId(ctx, lowerHeader)`, which reads only incoming request headers (`ctx.get(lowerHeader)` / `ctx.headers[lowerHeader]`). Pairing `requestId()` followed by `logger()` or `attachLogger()` therefore mints two different IDs and overwrites the response header. | `packages/middleware/request-id/src/middleware.ts:105-150`, `packages/middleware/request-id/src/constants.ts:1-12`, `packages/middleware/logger/src/index.ts:296-311,373-381,488-496`. |
| **SOURCE** | `ValidationError` defaults `message = 'Validation failed'` in its constructor, `fromField()`, and `fromFields()`, and `packages/middleware/validation/src/validate.ts` hardcodes `'Validation failed'` at lines `31`, `187`, and `325`. `toRejectedValidation()` (line `31`) overwrites any custom `err.message` when remapping `errorStatus`. Existing unit tests (`packages/errors/src/__tests__/validation.test.ts:27,172`) currently assert `'Validation failed'`. | `packages/errors/src/validation.ts:14,24,32`, `packages/middleware/validation/src/validate.ts:26-34,187,325`, `packages/errors/src/__tests__/validation.test.ts:27,172`. |
| **SOURCE** | `ErrorHandlerOptions.handlers` is typed as `Map<new (...args: unknown[]) => Error, (error: Error, ctx: Context) => void>`, rejecting concrete subclasses with required constructor parameters without casts. No `mapError` hook exists to translate framework-agnostic domain errors before envelope formatting. `notFoundHandler(message = 'Not Found')` already exists and is exported from `@nextrush/errors` and `nextrush`, but hardcodes the `nextrush.error.v1` body with no custom renderer option. | `packages/errors/src/middleware.ts:10-17,82-89,179-212`, `packages/errors/src/index.ts:121`, `packages/nextrush/src/index.ts:51`. |
| **SOURCE / OBSERVED** | `HttpMethod` / `CommonHttpMethod` now include `'QUERY'` (`packages/types/src/http.ts:7,15`). Companion versions vary across packages (`nextrush`/`core`/`types`/`errors` at `4.4.0`, `logger@2.0.1`, `request-id@1.0.2`, `validation@1.1.2`, `schema@1.0.0`, `adapter-edge@1.1.3`, `adapter-nextjs@1.2.1`, `body-parser@4.3.0`, `helmet@4.0.2`). Partial consumer upgrades (`4.1.0` + `4.4.0`) fail `tsc` with `HttpMethod` and structural `Application` mismatches. | Package manifests and `school-os-platform/docs/nextrush-dogfooding-issues.md` §6. |
| **SOURCE** | `StandardSchemaV1` (`packages/types/src/standard-schema.ts:1-52`) exposes only `{ readonly '~standard': StandardSchemaProps<Input, Output> }`, structurally clean, but has no compile-time check against real `arktype` `Type<T>`. `skills/nextrush-functional/SKILL.md` does not highlight `createValidate({ errorStatus })`, `errorHandler({ validationErrorStatus })`, `notFoundHandler()`, or a concise `createGuard()` recipe. | `packages/types/src/standard-schema.ts:1-52`, `skills/nextrush-functional/SKILL.md:1-140`. |
| **UNKNOWN** | Whether `arktype@3.x` emits any subtle runtime or `bun check` / `ts7` type-inference mismatch against `StandardSchemaV1`, `validate()`, `validated()`, and `runSchemaSyncOrAsync()` when installed without casts. Also **UNKNOWN** whether any downstream consumers depend on literal `error.message === 'Validation failed'` vs checking `error.code === 'VALIDATION_ERROR'`. | Requires installing real `arktype` in `devDependencies` and explicit semver review. |

## What Changes

- **Snapshot-reuse hub (`@nextrush/schema`):** Add `runStandardSchemaSnapshot()` so pre-resolved route schemas execute without re-calling `readStandardSchema()` per request (`runStandardSchemaSyncOrAsync()` delegates to it).
- **Real ArkType conformance & version bump (`@nextrush/validation`, `@nextrush/types`):**
  - Add real `arktype` (`3.0.11`) to `packages/middleware/validation/package.json` `devDependencies` (not runtime `dependencies`) and add real `arktype` conformance tests covering callable schemas for `body`, `query`, `params`, `.pipe()`, `.narrow()`, invalid payloads, and TypeScript `StandardSchemaV1` assignability with zero `as unknown as` casts.
  - Bump `@nextrush/validation` past `1.1.2` via Changeset so npm never serves different code under a reused version.
- **Request ID ↔ Logger ↔ Errors correlation continuity (`@nextrush/errors`, `@nextrush/logger`):**
  - Add shared `MAX_CORRELATION_ID_LENGTH`, `isSafeCorrelationId()`, and `readActiveRequestId()` in `@nextrush/errors` (already imported by `logger`, `request-id`, and `validation` — zero new dependency edges).
  - Update both `logger()` and `attachLogger()` in `@nextrush/logger` to check validated `ctx.state[stateKey]` (default `'requestId'`) **FIRST**, then incoming request headers, then mint a new ID (if enabled) — preventing spoofed headers from overriding `requestId({ trustIncoming: false })`, without mutating `ctx.headers`.
  - Add optional `stateKey?: string` to `LoggerMiddlewareOptions` (throwing `NextRushError` with `LOGGER_UNSAFE_STATE_KEY` for `__proto__`, `prototype`, `constructor`).
  - Propagate `readActiveRequestId(ctx)` into `errorHandler()` and `notFoundHandler()` default envelopes when `requestId` is absent.
- **Actionable `ValidationError` messages across all 3 validation paths (`@nextrush/errors`, `@nextrush/validation`, `@nextrush/core`, `@nextrush/class`):**
  - **BREAKING (v5 major):** Change `ValidationError` constructor, `fromField()`, and `fromFields()` to derive a concise, control-char-stripped, bounded summary message from `issues` (`5` issues / `512` chars, never echoing `received`) when no explicit `message` is provided, and expose `formatIssues()`. Explicit caller-supplied messages continue to win verbatim.
  - Fix `toRejectedValidation()` in `packages/middleware/validation/src/validate.ts` to preserve `err.message` when remapping `errorStatus`, and remove hardcoded `'Validation failed'` from `validate.ts` lines `187`/`325` and `packages/core/src/compiler/inline-contract.ts:27`.
  - **BREAKING (v5 major):** Align `@nextrush/class` `ValidationError` to use `CoreValidationError` with `formatStandardIssues(issues, target)` and emit canonical `toErrorEnvelope(...)` (`nextrush.error.v1`) with `target` in short-circuit mode.
- **Ergonomic `errorHandler()` & customizable `notFoundHandler()` (`@nextrush/errors`):**
  - Widen `ErrorHandlerOptions.handlers` key type from `new (...args: unknown[]) => Error` to `abstract new (...args: never[]) => Error` so concrete error subclasses with required constructor parameters work with zero casts.
  - Add optional non-recursive `mapError?: (error: Error, ctx: Context) => Error | undefined` hook running **before** `defaultLogger` (preventing false `500`-level logs on mapped `4xx` domain errors) while keeping `CAUGHT_ERROR_KEY` pointing to the original error and routing mapped/thrown errors through `toErrorEnvelope(..., { isProduction })`.
  - Extend the existing `notFoundHandler(messageOrOptions?: string | NotFoundHandlerOptions)` with double-response-safe `render?: (ctx: Context) => unknown` (`if (rendered !== undefined && !ctx.responded) ctx.json(rendered)`).
- **Release hygiene, `@nextrush/timer` deprecation, and companion compatibility (`framework-composition` / docs):**
  - Add the `@nextrush/timer` migration entry to `packages/nextrush/errors.json` `migrations` (already supported by the catalog schema) and record the `npm deprecate @nextrush/timer` command for release time.
  - Document a companion-package compatibility matrix for `4.1.x` → `4.4.x` / `v5` (calling out `HttpMethod` `'QUERY'` and `@nextrush/core` structural identity across adapters/middleware).
  - Add `.changeset/dogfooding-v5-dx-and-contract-fixes.md` covering every **published** changed package (`@nextrush/errors`, `@nextrush/class`, `@nextrush/validation`, `@nextrush/logger`, `@nextrush/core`, excluding unpublished `@nextrush/schema`).
- **Functional-track DX skill docs (`skills/nextrush-functional/SKILL.md`):**
  - Document `createValidate({ errorStatus: 422 })`, `errorHandler({ validationErrorStatus: 422, mapError })`, `notFoundHandler()`, and a concise `createGuard()` recipe to prevent copy-pasted permission wrappers.

### Non-goals

- Re-introducing `@nextrush/timer` or adding compatibility shims (already hard-removed per RFC-055 / ADR-0041 `OQ-04`).
- Adding `arktype`, `zod`, or `valibot` as runtime dependencies or peer dependencies of `@nextrush/validation` or `@nextrush/types`.
- Replacing the default `nextrush.error.v1` wire envelope or removing `notFoundHandler()`.
- Changing `compose()` dispatch semantics, router matching, or hot-path behavior for apps that do not enable the new hooks.
- Editing `school-os-platform` in this change (consumer workaround removal is a follow-up after NextRush publishes).

### RFC / ADR governance note

Per `AGENTS.md` §8, public API / error-contract changes (`ValidationError.message` default + `formatIssues()`, `ErrorHandlerOptions.mapError` + `handlers` widening, `NotFoundHandlerOptions.render`, and `LoggerMiddlewareOptions.stateKey`) require checking whether an existing RFC should be updated in place (e.g., `docs/RFC/request-data/004-validation.md` for `ValidationError` / ArkType) and recording any durable breaking-change decision in an ADR / Changeset before archiving. No new RFC number proliferation should occur.

## Capabilities

### New Capabilities

None — every requirement maps to an existing durable capability in `openspec/README.md`.

### Modified Capabilities

- `agent-experience`: Update `ValidationError` default message / `formatIssues()` and status-remap preservation; add `errorHandler()` contravariant `handlers` typing and optional `mapError` hook; add optional custom envelope rendering to `notFoundHandler()`; document functional-track `createValidate` / `errorHandler` / `createGuard` guidance.
- `observability`: Require `@nextrush/logger` (`logger()` and `attachLogger()`) to reuse validated `ctx.state[stateKey]` (default `'requestId'`) from `@nextrush/request-id` before minting a new ID, without mutating incoming request headers.
- `portable-middleware`: Require `@nextrush/validation` to be tested directly against real callable Standard Schema implementations (specifically `arktype`) without unsafe casts, preserving edge portability (zero `node:*` imports).
- `framework-composition`: Enforce non-colliding publish versions for changed packages (bumping `@nextrush/validation` past `1.1.2`), document companion-package compatibility across `@nextrush/types` `HttpMethod` / `@nextrush/core` changes, and track `@nextrush/timer` npm deprecation and migration guidance.

## Impact

- **Affected packages:** `@nextrush/validation`, `@nextrush/errors`, `@nextrush/logger`, `@nextrush/types` (type-only test), `nextrush` (migration metadata / `errors.json` if applicable), `skills/nextrush-functional`.
- **Public surface impact:**
  - Zero new root barrel runtime exports required in `@nextrush/errors`, `@nextrush/logger`, `@nextrush/validation`, or `nextrush` (`Object.keys()` locks remain unchanged).
  - Additive instance method `ValidationError.prototype.formatIssues()`, additive option properties (`ErrorHandlerOptions.mapError`, `LoggerMiddlewareOptions.stateKey`), widened contravariant `ErrorHandlerOptions.handlers` key type, and overloaded `notFoundHandler(messageOrOptions?: string | NotFoundHandlerOptions)`.
  - One intentional behavior change: `ValidationError.message` default changes from `'Validation failed'` to an issue-derived summary when no custom message is passed (requires maintainer confirmation of major vs minor/opt-in in `design.md`).
- **Runtime portability:** All touched packages remain L1 Web-portable (`zero` `node:*` / `Bun` / `Deno` / `process` imports). Conformance on Node, Bun, and Deno remains applicable when `@nextrush/logger`, `@nextrush/validation`, and `@nextrush/errors` change; `workerd` remains `UNMEASURED` unless executed.
- **Dependencies:** Adds `arktype` strictly to `devDependencies` of `packages/middleware/validation` (check workspace graph for zero cycles; no runtime bundle impact).
- **Pre-mortem (high-value failure modes):**
  1. *Status quo (do nothing):* Consumers keep writing `toObjectStandardSchema()`, `shareRequestIdWithLogger()`, custom `formatValidationError()` wrappers, `as unknown as` casts in `errorHandler({ handlers })`, and duplicating `withPermission()` 30+ times; npm `1.1.2` continues breaking ArkType users silently.
  2. *`ValidationError.message` leak or unbounded size:* Formatting huge/nested validation issue lists (or echoing attacker-controlled `received` values) into `error.message` could blow up log/response sizes or leak PII/secrets. **Mitigation:** Format only `path` and `message`, cap entry count and total length with truncation marker, never echo `received` values. Verified by boundary and adversarial tests.
  3. *Prototype pollution / CRLF injection via `ctx.state[stateKey]` in `@nextrush/logger`:* Reading an attacker-influenced or malformed `ctx.state.requestId` without validation could reintroduce CRLF header injection or prototype-key lookup. **Mitigation:** Reject dangerous `stateKey` values (`__proto__`, `prototype`, `constructor`) at construction, use `Object.hasOwn`, and pass the read value through `isSafeCorrelationId()` before logging or setting the response header.
  4. *`mapError` infinite recursion or 5xx leakage:* A consumer `mapError` throwing an error or returning an internal `500` with raw details could bypass production redaction. **Mitigation:** Route the mapped error through the exact same `toErrorEnvelope(..., { isProduction })` redaction path and guard against a throwing `mapError` (surface the thrown error safely through production redaction without double-sending headers).
  5. *Real `arktype` incompatible with `tsdown` / `bun check` / `tsc`:* Real `arktype@3.x` might rely on TS features or emit circular types causing `typecheck` failure or `devDependency` bloat. **Mitigation:** Install `arktype` only in `packages/middleware/validation` `devDependencies` (verify pnpm catalog and `validate:bundle-size` show `0 B` runtime growth).
  6. *Version skew on npm publish:* Publishing fixes without bumping `@nextrush/validation` past `1.1.2` leaves registries and lockfiles serving stale code. **Mitigation:** Enforce explicit Changeset bump and compare local vs published version before release.
  7. *Double-handling 404 responses:* If `notFoundHandler({ render })` writes when `ctx.responded` is already `true` or `ctx.status !== 404`, it could overwrite valid responses or trigger double-response warnings. **Mitigation:** Guard strictly on `!ctx.responded && ctx.status === 404`, matching the existing `sendNotFound()` invariant.
