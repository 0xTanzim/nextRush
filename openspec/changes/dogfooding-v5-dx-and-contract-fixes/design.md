# Design

## Context

See `proposal.md` ("Why" and "Evidence summary") for the full consumer evidence and verified source facts from `school-os-platform` and `/home/tanzim/project/framework/nextrush`.

### Verified execution paths affected

1. **Validation path (`@nextrush/schema` -> `@nextrush/validation` -> `@nextrush/errors`):**
   - `validate(arg, options)` (`packages/middleware/validation/src/validate.ts:36`) calls `normalizeSchemas(arg)` (`validate.ts:395`), which calls `isStandardSchema()` -> `readStandardSchema()` (`packages/schema/src/index.ts:51-94`, already accepting `typeof value === 'function'`).
   - `runSchemaSyncOrAsync()` (`packages/middleware/validation/src/run-schema.ts:6-19`) invokes `runStandardSchemaSyncOrAsync()` and throws `new ValidationError(mapIssues(issues, pathPrefix))` with **no** explicit message.
   - `validate.ts:31` (`toRejectedValidation()`), `validate.ts:187` (sync multi-target merge), and `validate.ts:325` (async multi-target merge) all hardcode `'Validation failed'`, and line `31` discards any custom `err.message` when `err.status !== errorStatus`.
   - `ValidationError` (`packages/errors/src/validation.ts:14,24,32`) defaults `message = 'Validation failed'` in its constructor, `fromField()`, and `fromFields()`.
   - Runtime error boundary: `errorHandler()` (`packages/errors/src/middleware.ts:71-131`) catches `err`, runs `handlers` (`line 82-89`), computes `status` (including `validationErrorStatus` override for `ValidationError` when `err.status === 400`, `lines 93-101`), and emits `toErrorEnvelope(err, { isProduction, traceId })` (`line 111`).
2. **Unmatched 404 path (`@nextrush/errors`):**
   - `notFoundHandler(message = 'Not Found')` (`packages/errors/src/middleware.ts:192-212`) runs `next()` and calls `sendNotFound(ctx, message)` (`lines 179-190`), which writes `nextrush.error.v1` only when `!ctx.responded && ctx.status === 404`.
   - Re-exported by `packages/errors/src/index.ts:121` and `packages/nextrush/src/index.ts:51`.
3. **Request correlation path (`@nextrush/request-id` -> `@nextrush/logger`):**
   - `requestId()` (`packages/middleware/request-id/src/middleware.ts:60-150`) sets `ctx.state[stateKey]` (default `'requestId'`) and calls `setRequestIdHeader(ctx, id)` on the **response** header (`X-Request-Id`); it never writes `ctx.headers`.
   - `logger()` (`packages/middleware/logger/src/index.ts:373-381`) and `attachLogger()` (`packages/middleware/logger/src/index.ts:488-496`) both call `getCorrelationId(ctx, lowerHeader)` (`lines 296-311`), which reads only incoming request headers via `ctx.get(lowerHeader)` / `ctx.headers[lowerHeader]`. When `undefined`, both mint a second UUID and overwrite the response header.
4. **Surface locks & dependency direction:**
   - `@nextrush/errors` depends only on `@nextrush/stage-meta` and `@nextrush/types`.
   - `@nextrush/logger` depends on `@nextrush/errors`, `@nextrush/log`, `@nextrush/stage-meta`, and `@nextrush/types` (no dep on `@nextrush/request-id` — zero cycle risk!).
   - `@nextrush/validation` depends on `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage-meta`, and `@nextrush/types`. Adding `arktype` strictly to `devDependencies` keeps zero runtime deps and zero bundle growth.
   - All three packages are L1 Web-portable (`zero` `node:*` imports).

## Goals / Non-Goals

**Goals:**
- Close every verified v5 dogfooding gap at the lowest authoritative package owner with zero new runtime dependencies or package cycles.
- Keep zero new root-barrel runtime exports (`Object.keys()` surface locks in `@nextrush/errors`, `@nextrush/logger`, `@nextrush/validation`, and `nextrush` stay unchanged).
- Preserve hot-path discipline (zero extra allocations when `mapError` / `render` are absent; `Object.hasOwn` lookup only when incoming header is missing in `logger`).
- Prevent secret/PII leakage and header injection across `ValidationError.message`, `mapError`, and `ctx.state[stateKey]`.

**Non-Goals:**
- Modifying `@nextrush/request-id` to mutate incoming `ctx.headers` (violates "never mutate caller inputs" and hides header provenance).
- Adding a second 404 hook onto `errorHandler()` when `notFoundHandler()` already owns unmatched `404`s.
- Changing `validate()` to coerce or bundle ArkType/Zod/Valibot at runtime.
- Creating a new RFC file when `docs/RFC/request-data/004-validation.md` can be updated in place if needed.

## Decisions

### D1. Reuse `ctx.state[stateKey]` inside `@nextrush/logger` and `@nextrush/errors` (`state -> header -> mint`)
- **Decision:** Add `MAX_CORRELATION_ID_LENGTH`, `isSafeCorrelationId()`, and `readActiveRequestId()` to `@nextrush/errors` (already imported by `@nextrush/logger`, `@nextrush/request-id`, and `@nextrush/validation` — zero new dependency edges). Add optional `stateKey?: string` (default `'requestId'`) to `LoggerMiddlewareOptions`, rejecting `['__proto__', 'prototype', 'constructor']` at construction with `NextRushError` (`LOGGER_UNSAFE_STATE_KEY`). In a single shared helper `resolveCorrelationId(ctx, lowerHeader, stateKey, shouldGenerateId)` used by **both** `logger()` and `attachLogger()`:
  1. Check `ctx.state[stateKey]` via `readActiveRequestId()` (`Object.hasOwn` + `isSafeCorrelationId`) **FIRST** so spoofed incoming headers cannot override `requestId({ trustIncoming: false })`.
  2. Otherwise, check incoming header via `getCorrelationId(ctx, lowerHeader)`.
  3. Otherwise, if `shouldGenerateId`, call `generateCorrelationId()`.
  4. Never mutate `ctx.headers`.
- **Envelope propagation:** `errorHandler()` and `notFoundHandler()` also read `readActiveRequestId(ctx)` when `requestId` is absent, keeping `requestId()`, `logger()`, `errorHandler()`, and `notFoundHandler()` aligned on one ID.
- **Rationale:** Fixes both mirrored entrypoints (`logger()` and `attachLogger()`) in one owner, avoids coupling `@nextrush/logger` to `@nextrush/request-id`, respects explicit incoming header precedence, and closes CRLF / prototype-key attack vectors.
- **Alternative rejected:** Mutating `ctx.headers['x-request-id']` inside `requestId()` — rejected because it breaks immutability of incoming request headers and blurs untrusted client input vs server-minted IDs.

### D2. Derive bounded `ValidationError.message` from `issues` + add `formatIssues()` + preserve message in `toRejectedValidation()`
- **Decision:** Add a module-local helper `formatValidationIssues(issues: readonly ValidationIssue[]): string` in `packages/errors/src/validation.ts`:
  - Returns `'Validation failed'` when `issues.length === 0`.
  - Formats up to `MAX_MESSAGE_ISSUES = 5` entries as `${issue.path}: ${issue.message}` (or just `${issue.message}` when `issue.path === ''`), truncating each segment safely and capping total length at `MAX_MESSAGE_LENGTH = 512` characters.
  - Appends ` (+N more)` when additional issues exist.
  - **Never** reads `issue.received`, `issue.expected`, or `issue.rule` (prevents echoing secret inputs or large objects into logs/responses).
  - Add instance method `formatIssues(): string` on `ValidationError`.
  - Change default message when `message === undefined` in constructor, `fromField()`, and `fromFields()` to `formatValidationIssues(issues)`.
  - In `packages/middleware/validation/src/validate.ts`:
    - `toRejectedValidation()` (line `31`): `new ValidationError(err.issues, err.message, errorStatus)` (preserves custom or derived message!).
    - Lines `187` and `325`: `new ValidationError(mergedIssues, undefined, errorStatus)` so `ValidationError` owns the formatting contract in one place.
  - In `packages/core/src/compiler/inline-contract.ts` (line `27`): pass `undefined` instead of hardcoded `'Validation failed'`.
  - In `packages/class/src/validation.ts`: delegate `ValidationError` formatting to `CoreValidationError` with `formatStandardIssues(issues, target)` and emit canonical `toErrorEnvelope(...)` (`nextrush.error.v1`) with `target` in short-circuit mode.
  - In `packages/schema/src/index.ts`: add `runStandardSchemaSnapshot()` so pre-resolved route snapshots execute without re-calling `readStandardSchema()` per request.
- **Alternatives considered:**
  - *Status quo:* Forces every consumer to duplicate `formatValidationError()` in two files (as SchoolOS had to).
  - *Keep default `'Validation failed'` and only add `formatIssues()`:* Safer for strict semver-minor, **but** leaves `error.message` unhelpful for consumers using default `nextrush.error.v1` envelopes. Because `packages/errors/src/__tests__/validation.test.ts:27,172` assert literal `'Validation failed'`, **this decision is flagged as BREAKING (semver-major for v5)** — see Open Questions if maintainer prefers a v4 minor-compatible opt-in flag instead.

### D3. Contravariant `handlers` Map key type + optional `mapError` hook on `errorHandler()`
- **Decision:**
  - Change `ErrorHandlerOptions.handlers` from:
    `Map<new (...args: unknown[]) => Error, (error: Error, ctx: Context) => void>`
    to:
    `Map<abstract new (...args: never[]) => Error, (error: Error, ctx: Context) => void>`.
  - Add `mapError?: (error: Error, ctx: Context) => Error | undefined` to `ErrorHandlerOptions`.
  - Execution order inside `handleCaught(ctx, error)`:
    1. `const originalErr = toError(error)` and record `CAUGHT_ERROR_KEY`.
    2. If `mapError !== undefined`, invoke once inside `try { const mapped = mapError(originalErr, ctx); if (mapped !== undefined) err = toError(mapped); } catch (mapErr) { err = toError(mapErr); }` (never recurse).
    3. Invoke `logger(err, ctx)` (or `defaultLogger(err, ctx, isProduction)`) so mapped `4xx` errors log at `[WARN]` rather than false `500`-level `[ERROR]`.
    4. Guard `if (ctx.responded) return;`.
    5. Run `handlerList` (`handlers` Map) against `err`.
    6. Continue through the existing `status`, `validationErrorStatus`, `transform`, `toErrorEnvelope(..., { isProduction, traceId })`, `readActiveRequestId(ctx)` propagation, and fail-closed `includeStack` paths.
- **Alternative rejected:** Adding `try/catch` middleware in consumer apps — forces boilerplate in every app and risks bypassing `toErrorEnvelope()` production redaction.

### D4. Extend existing `notFoundHandler()` instead of adding `notFound` to `errorHandler()`
- **Decision:** Overload `notFoundHandler`:
  ```ts
  export interface NotFoundHandlerOptions {
    message?: string;
    render?: (ctx: Context) => unknown;
  }
  export function notFoundHandler(messageOrOptions?: string | NotFoundHandlerOptions): Middleware;
  ```
  - Export `type NotFoundHandlerOptions` from `packages/errors/src/index.ts` (type-only; zero runtime export change!).
  - Keep `sendNotFound()` strictly guarded on `!ctx.responded && ctx.status === 404` and returning exact `RESOLVED_PROMISE` on sync paths (preserving `optimization-contracts.test.ts:39`).
  - If `options.render` is provided, call `const rendered = render(ctx); if (rendered !== undefined && !ctx.responded) ctx.json(rendered);` inside the `!ctx.responded && ctx.status === 404` guard; do not swallow errors thrown by `render`.
- **Rationale:** One authoritative owner for unmatched 404 handling (`notFoundHandler` is already exported from both `@nextrush/errors` and `nextrush`), zero regression to `RESOLVED_PROMISE` fast path, zero breaking change to `notFoundHandler('Custom')`.
- **Alternative rejected:** Adding `errorHandler({ notFound })` — creates two competing 404 owners and blurs error-boundary responsibility with unmatched-route handling.

### D5. Real `arktype` in `@nextrush/validation` `devDependencies` + version bump + compatibility matrix
- **Decision:**
  - Add `"arktype": "^3.0.11"` (matching the dogfooded version; verify latest compatible version on install if online, or record exact installed version) to `packages/middleware/validation/package.json` `devDependencies` (not `dependencies` or `peerDependencies`).
  - Replace/augment the mock ArkType check with a dedicated real-ArkType conformance test file (`packages/middleware/validation/src/__tests__/arktype-conformance.test.ts` — planned) with zero `as unknown as StandardSchemaV1` casts, testing `body`, `query`, `params`, `.pipe()`, `.narrow()`, invalid payloads, `toRejectedValidation()` message preservation, and `expectTypeOf` / `StandardSchemaV1` assignability.
  - Add a Changeset bumping `@nextrush/validation` past `1.1.2` (and covering `@nextrush/errors` and `@nextrush/logger`).
  - Record `@nextrush/timer` deprecation command + companion compatibility matrix in migration/release docs and update `skills/nextrush-functional/SKILL.md`.
- **Note on `pnpm-workspace.yaml` / lockfile:** Adding `arktype` directly to `packages/middleware/validation` `devDependencies` avoids polluting the root tooling catalog if no other package uses it; confirm zero workspace dependency cycles and `0 B` bundle impact via `pnpm validate:bundle-size`.

## Risk-Ranked Failure Analysis

| Priority | Failure mode | Trigger & interacting state | Blast radius / propagation | Detection / containment / recovery | Guarding test |
|---|---|---|---|---|---|
| **High** | `ValidationError.message` echoes secrets or bloats responses | Huge issue list (`50+`) or schema includes `received` password/token in issue metadata | PII/secret leak in HTTP response + log ingestion bloat | Format only `path` + `message`, cap count (`5`) and length (`512`), append `(+N more)` | Boundary & secret-exclusion test in `packages/errors/src/__tests__/validation.test.ts` |
| **High** | CRLF / prototype pollution via `ctx.state[stateKey]` in `@nextrush/logger` | Untrusted code sets `ctx.state.requestId = 'a\r\nb'` or caller configures `stateKey: '__proto__'` | Header injection or prototype lookup in response headers and structured logs | Reject dangerous `stateKey` at construction; `Object.hasOwn` read; validate via `isSafeCorrelationId()` | Adversarial correlation-ID & `stateKey` tests in `packages/middleware/logger/src/__tests__/` |
| **High** | `mapError` throws or leaks internal 5xx details in production | Consumer `mapError` crashes on unexpected error or returns non-exposed `500` | Unhandled rejection, double response, or leaked stack/SQL in prod | Guard `mapError` in single `try/catch` (no recursion); preserve `ctx.responded` guard; route through `toErrorEnvelope(..., { isProduction })` | `errorHandler` composite + failure tests in `packages/errors/src/__tests__/middleware.test.ts` |
| **Med** | Real `arktype` breaks `typecheck` / `tsdown` / `bun check` | `arktype` `Type<T>` differs subtly from mock `StandardSchemaV1` | Consumer TS errors or broken build | Pin `arktype` only in `devDependencies`; run `typecheck`, `build`, `validate:bundle-size` | Planned `arktype-conformance.test.ts` |
| **Med** | `notFoundHandler({ render })` breaks `RESOLVED_PROMISE` fast path or overwrites `404` handler response | Matched route already called `ctx.json(..., 404)` or sync 200 route | Double-response warning or hot-path perf regression | Keep `!ctx.responded && ctx.status === 404` guard; keep sync `RESOLVED_PROMISE` return | `packages/errors/src/__tests__/middleware.test.ts` & `optimization-contracts.test.ts` |
| **Med** | Republishing `@nextrush/validation@1.1.2` | Missing version bump before npm publish | Lockfiles silently keep broken callable-schema build | Changeset strictly `> 1.1.2`; verify via `pnpm verify:release-state` / `changeset status` | Release hygiene task |

## Risk-Based Scenario Matrix

| Dimension | Coverage / Reason |
|---|---|
| Normal | `requestId()` + `logger()` / `attachLogger()` share ID; real ArkType valid body/query/params; `ValidationError` readable default message; `mapError` domain → `422`; `notFoundHandler({ render })` custom 404; `createGuard()` recipe. |
| Boundary | `ValidationError` with `0` issues (`'Validation failed'`), `1` issue, `5` issues, `50` issues (capped at `512` chars + `(+N more)`); correlation ID length `128` vs `129`. |
| Invalid / untrusted input | CRLF/control chars in `ctx.state.requestId`; `stateKey` in `['__proto__', 'prototype', 'constructor']`; `issue.received` containing secret string; invalid ArkType payload across multi-target schema. |
| Ordering / state interaction | Incoming `x-request-id` header takes precedence over `ctx.state.requestId`; `requestId()` before `logger()` vs `logger()` without `requestId()`; explicit `ValidationError.message` preserved across `errorStatus: 422` remap; `notFoundHandler` after matched `200` and already-answered `404`. |
| Concurrency | `20` concurrent requests through `requestId()` + `logger()` settling out of order keep correlation IDs isolated. |
| Retries / duplicates | N/A — stateless per-request middleware; no retry loops or side-effecting storage introduced. |
| Timeout / cancellation | N/A — synchronous validation-error formatting, state lookup, and error mapping introduce no new timers or async waits. |
| Partial failure | Multi-target schema (`body` valid, `query` + `params` invalid) aggregates both issues in one `422`; throwing `mapError` still fails closed with redacted `500`. |
| Resource exhaustion | `ValidationError` message capped (`5` issues / `512` chars) to bound log and response payload allocation. |
| Startup / shutdown | Construction-time rejection of dangerous `stateKey` in `logger()` / `attachLogger()`. No background handles or shutdown hooks added. |
| Cleanup | No listeners, timers, or pooled mutable state retained across requests. |
| Runtime differences | All touched packages stay L1 Web-portable (`zero` `node:*` imports). Node/Bun/Deno conformance applicable where installed; `workerd` remains `UNMEASURED` unless executed. |

## Test Layer & Oracle Mapping

| Requirement / Scenario | Test layer & real boundary | Fixture & independent oracle | Key assertions | Failure signal if reverted |
|---|---|---|---|---|
| `ValidationError` default message, `formatIssues()`, cap & secret exclusion | Unit + integration (`packages/errors/src/__tests__/validation.test.ts` + `middleware.test.ts`) | `0`, `1`, `2`, `5`, `50` issues with `received: 'sk_live_secret'`; oracle = explicit expected summary string & length bound | Exact formatted message, explicit custom message preserved, `length <= 512`, `(+N more)`, no secret substring | Returns `'Validation failed'`, exceeds cap, or leaks secret |
| `toRejectedValidation()` preserves `err.message` on `400 -> 422` | Middleware integration (`packages/middleware/validation/src/__tests__/validate.test.ts`) | Schema producing custom/derived `ValidationError` with `{ errorStatus: 422 }` | `status === 422`, `code === 'VALIDATION_ERROR'`, exact `message` preserved | Overwrites `message` with `'Validation failed'` |
| Real ArkType callable schemas (no casts) | Real `app.fetch()` integration + compile-time type test (`packages/middleware/validation/src/__tests__/arktype-conformance.test.ts`, planned) | Real `arktype` `type()` schemas for `body`, `query`, `params`, `.pipe()`, `.narrow()` | Valid transformed outputs match oracle; invalid payloads return `422` with `body.*`/`query.*`/`params.*` issues; zero `as unknown as` casts; `StandardSchemaV1` assignable | `TypeError` on callable schema or TS assignability failure |
| `requestId()` + `logger()` / `attachLogger()` ID continuity & isolation | Real middleware composition (`packages/middleware/logger/src/__tests__/request-id-integration.test.ts`, planned) | Real `requestId()` + `logger()` & `attachLogger()` with custom `stateKey`, incoming header, CRLF state, dangerous `stateKey`, `20` concurrent async requests | `ctx.state[stateKey] === ctx.log.getCorrelationId() === response header`; `ctx.headers` unchanged; incoming header wins; CRLF rejected; dangerous `stateKey` throws; zero cross-request bleed | Mismatched UUIDs, mutated `ctx.headers`, CRLF emitted, or cross-request bleed |
| `errorHandler()` contravariant `handlers`, `mapError`, and redaction | Middleware integration + compile-time TS (`packages/errors/src/__tests__/middleware.test.ts`) | Subclass `class DomainNotFoundError extends Error { constructor(readonly id: string) { ... } }`, `mapError` mapping/throwing, `isProduction: true` | Compiles with zero casts; typed handler invoked; mapped `422` returned; unmapped DB error & throwing `mapError` return redacted `500`; `ctx.responded` respected | TS error without cast, unredacted `500`, or double response |
| `notFoundHandler` string overload + `{ render }` | Middleware integration (`packages/errors/src/__tests__/middleware.test.ts` + `optimization-contracts.test.ts`) | Unmatched `404`, matched `200`, already-answered `404` | Custom JSON on unmatched `404`; `200` and answered `404` untouched; string overload keeps `nextrush.error.v1`; sync `RESOLVED_PROMISE` preserved | Overwrites answered `404`, breaks `RESOLVED_PROMISE`, or drops string overload |
| Public surface & bundle guard | Repo gates (`public-surface.test.ts`, `validate:package-exports`, `validate:bundle-size`, `validate:v5-invariants`) | Built `dist/` of changed packages | Exact `Object.keys()` locks pass; zero `node:*` imports; `arktype` absent from `dist/` and `dependencies` | Unexpected export, `node:*` import, or runtime dep leak |

## Migration Plan & Rollback

1. **Implementation order:** `arktype` devDependency + RED tests first → `@nextrush/errors` (`ValidationError`, `errorHandler`, `notFoundHandler`) → `@nextrush/validation` (`toRejectedValidation`, lines `187`/`325`) → `@nextrush/logger` (`resolveCorrelationId`, `stateKey`) → docs/skill + Changesets + compatibility matrix → full local gates.
2. **Release & npm deprecation (maintainer-executed):**
   - Run `npm deprecate @nextrush/timer "Removed in NextRush v5 — use responseTime() / serverTiming() from @nextrush/telemetry or @nextrush/observe."`
   - Publish bumped `@nextrush/validation` (strictly `> 1.1.2`), `@nextrush/errors`, and `@nextrush/logger` via Changesets.
3. **Consumer follow-up (`school-os-platform`, separate task after publish):**
   - Delete `toObjectStandardSchema()` (`packages/server/src/core/validation.ts:20-23`), `shareRequestIdWithLogger()` (`packages/server/src/core/request-context.ts`), `formatValidationError()` / `formatValidationIssues()`, and replace `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`.
4. **Rollback:** Every change is isolated to `@nextrush/errors`, `@nextrush/validation`, `@nextrush/logger`, and docs; reverting the commits restores prior behavior with zero data migration or persistent state changes.

## Open Questions

All 3 original open questions were resolved during approval:
1. **Semver for `ValidationError.message` default & `@nextrush/class` short-circuit:** Approved as **v5 major breaking change**.
2. **`arktype` devDependency version:** Pinned to `3.0.11` in `packages/middleware/validation/package.json` `devDependencies`.
3. **`nextrush/errors.json` migrations:** Confirmed `migrations` array already exists (`lines 320-337`); `@nextrush/timer` entry added.
4. **Deferred follow-up:** Adding `headers` target parity to `@nextrush/validation` is deferred to a separate change to keep blast radius focused.
