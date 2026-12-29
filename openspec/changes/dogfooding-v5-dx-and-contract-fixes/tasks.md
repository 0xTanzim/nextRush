# Tasks

> Tracked checkboxes reflect **verified executed status only** (unchecked = not yet completed or not executed in this session).

## 1. Snapshot Hub & Real ArkType Conformance (`@nextrush/schema`, `@nextrush/validation`)

- [x] 1.1 Add `runStandardSchemaSnapshot()` in `packages/schema/src/index.ts` (with `runStandardSchemaSyncOrAsync()` delegating to it), update `packages/schema/src/__tests__/public-surface.test.ts`, and verify with `pnpm --filter @nextrush/schema test && pnpm --filter @nextrush/schema build` (`3/3` files, `16/16` passed).
- [x] 1.2 Add `"arktype": "3.0.11"` strictly to `devDependencies` of `packages/middleware/validation/package.json` and confirm `arktype` is absent from `dependencies` and `peerDependencies`.
- [x] 1.3 Add `packages/middleware/validation/src/__tests__/arktype-conformance.test.ts` exercising real `arktype` callable schemas (`body`, `query`, `params`, `.pipe()`, `.narrow()`, invalid `422` payload, `errorStatus: 422` preservation, and `StandardSchemaV1` assignability with zero `as unknown as` casts); verify with `pnpm --filter @nextrush/validation test && pnpm --filter @nextrush/validation typecheck && pnpm --filter @nextrush/validation build` (`11/11` files, `103/103` passed; `0` type errors).

## 2. `ValidationError` Formatting Across All 3 Validation Paths (`@nextrush/errors`, `@nextrush/validation`, `@nextrush/core`, `@nextrush/class`)

- [x] 2.1 Write failing RED tests in `packages/errors/src/__tests__/validation.test.ts` covering `0` issues, multi-issue summary, `formatIssues()`, `50`-issue cap (`<= 512` chars + `(+N more)`), control-char stripping, and `issue.received` secret exclusion; observed failure before implementation (`7 failed | 301 passed`).
- [x] 2.2 Implement `formatValidationIssues()` and `ValidationError.prototype.formatIssues()` in `packages/errors/src/validation.ts`, update constructor / `fromField()` / `fromFields()` defaults, and update `packages/errors/src/__tests__/public-surface.test.ts`; verify GREEN via `pnpm --filter @nextrush/errors test && build && typecheck` (`26/26` files, `308/308` passed; `0` type errors).
- [x] 2.3 Update `packages/middleware/validation/src/validate.ts` (`toRejectedValidation()` preserves `err.message`; multi-target paths pass `undefined`), reconcile `packages/middleware/validation/src/__tests__/validate.test.ts:455`, and add custom-message remap test; verify GREEN (`103/103` passed).
- [x] 2.4 Align `packages/core/src/compiler/inline-contract.ts:27` (pass `undefined` instead of `'Validation failed'`) and `packages/class/src/validation.ts` (`CoreValidationError` with `formatStandardIssues(issues, target)` + canonical `toErrorEnvelope(...)` short-circuit with `target`); verify via `@nextrush/core` / `@nextrush/class` tests, builds, and typechecks (`@nextrush/class` `16/16` files, `101/101` passed; `0` type errors in `201` + `182` files).

## 3. Typed `errorHandler()`, `mapError`, `requestId` Propagation, and `notFoundHandler()` (`@nextrush/errors`)

- [x] 3.1 Add `MAX_CORRELATION_ID_LENGTH`, `isSafeCorrelationId()`, and `readActiveRequestId()` in `packages/errors/src/trace-context.ts`, export from `packages/errors/src/index.ts`, and lock in `packages/errors/src/__tests__/public-surface.test.ts`.
- [x] 3.2 Add failing RED tests in `packages/errors/src/__tests__/middleware.test.ts` and implement contravariant `ErrorHandlerOptions.handlers`, non-recursive `mapError` (running before `defaultLogger`), `requestId` propagation in `errorHandler()` and `notFoundHandler()`, and double-response-safe `notFoundHandler({ message?, render? })`; verify GREEN via `pnpm --filter @nextrush/errors test && build && typecheck`.

## 4. Spoofing-Safe `requestId()` ↔ `@nextrush/logger` Correlation Continuity (`@nextrush/logger`)

- [x] 4.1 Write failing RED integration tests in `packages/middleware/logger/src/__tests__/request-id-integration.test.ts` covering `ctx.state.requestId` reuse, spoofed incoming header vs server-minted state, custom `stateKey` in `logger()` and `attachLogger()`, CRLF/oversized rejection, dangerous `stateKey` construction rejection, and `20` concurrent async requests; observed failure before implementation (`8 failed | 74 passed`).
- [x] 4.2 Implement `validateStateKey()` (throwing `NextRushError` `LOGGER_UNSAFE_STATE_KEY`) and shared `resolveCorrelationId()` (`state -> header -> mint`) reusing `@nextrush/errors` helpers in `packages/middleware/logger/src/index.ts` for both `logger()` and `attachLogger()`; verify GREEN via `pnpm --filter @nextrush/logger test && build && typecheck` (`8/8` files, `82/82` passed; `0` type errors).

## 5. Docs, Migrations, Skills & Changesets

- [x] 5.1 Append `@nextrush/timer` deprecation mapping to `packages/nextrush/errors.json` `migrations` array.
- [x] 5.2 Update `skills/nextrush-functional/SKILL.md` with `createValidate({ errorStatus: 422 })`, `errorHandler({ validationErrorStatus: 422, mapError })`, `notFoundHandler({ render })`, `createGuard()`, and `@nextrush/telemetry` / `@nextrush/observe` timing note.
- [x] 5.3 Add `.changeset/dogfooding-v5-dx-and-contract-fixes.md` (excluding unpublished `@nextrush/schema`) and verify with `pnpm validate:changeset-baselines` (`41` packages across `31` changesets passed).
- [x] 5.4 Add companion-package upgrade compatibility matrix (`4.1.x` -> `4.4.x` / `v5`, `HttpMethod` `'QUERY'`, `@nextrush/core` structural identity, `@nextrush/timer` replacement) in `docs/guides/v5-companion-compatibility.md` and reconcile `docs/RFC/request-data/004-validation.md`.

## 6. Cross-Package Verification & Independent Review

- [x] 6.1 Run repo invariant gates: `pnpm validate:package-exports` (`47` packages), `pnpm validate:ax-errors` (`594` files, `0` violations), `pnpm validate:v5-invariants` (`0` violations), `pnpm validate:security-hygiene` (`0` violations), `pnpm validate:doc-links` (`4389` links / `657` files), and `pnpm validate:changeset-baselines`.
- [x] 6.2 Run `pnpm validate:bundle-size` and confirm zero runtime bundle growth from `arktype` `devDependency` and shared `@nextrush/errors` helpers (all 9 targets + cold route-table gates passed).
- [x] 6.3 Run mutation checks (ATTACK) explicitly on the new guards: `logger` `state -> header` precedence (`KILLED`), `validate.ts:31` message preservation (`KILLED`), `ValidationError` `MAX_MESSAGE_LENGTH` cap (`KILLED`), and `notFoundHandler` `!ctx.responded` guard (`KILLED`).
- [ ] 6.4 Run independent adversarial review before pushing (local self-review and `git diff` comment hygiene verified by implementer).

## Workflow follow-up

- Maintainer executes `npm deprecate @nextrush/timer "Removed in NextRush v5 — use responseTime() / serverTiming() from @nextrush/telemetry or @nextrush/observe."` when cutting the release.
- Publish the bumped `@nextrush/errors`, `@nextrush/class`, `@nextrush/validation`, `@nextrush/logger`, and `@nextrush/core` packages via Changesets (never republish `@nextrush/validation@1.1.2`).
- In `school-os-platform` (separate task after publish), remove `toObjectStandardSchema()`, `shareRequestIdWithLogger()`, `formatValidationError()` / `formatValidationIssues()`, and migrate `@nextrush/timer` to `@nextrush/telemetry` / `@nextrush/observe`.
- Run `workerd` conformance (`UNMEASURED` in this session) if targeting Cloudflare Workers.
- Sync deltas into `openspec/specs/{agent-experience,observability,portable-middleware,framework-composition}/spec.md` and archive `dogfooding-v5-dx-and-contract-fixes` once verified and reviewed.
