# RFC-062 — `@nextrush/testing` v2.0.0: Explicit `@nextrush/body-parser` Opt-In

| Field | Value |
| --- | --- |
| **RFC ID** | `RFC-062` |
| **Primary group** | `dev-tooling` |
| **Status** | `Implemented` (ADR-0044 Call 5) |
| **Date** | `2026-12-25` |
| **Affected packages** | `@nextrush/testing` (v2.0.0 major), `@nextrush/body-parser` |
| **Related decisions** | `ADR-0044` (Call 5) |

---

## 1. Problem

Before this RFC, `packages/testing/src/test-module.ts` installed an undocumented, hand-rolled body-parsing middleware inside `TestModule.compile()` for every non-`GET`/`HEAD` request. It duplicated `@nextrush/body-parser` and silently diverged from production applications on:

- `multipart/form-data` parsing (reconstructs a `Request` with `method: 'POST'` and calls `.formData()` without `@nextrush/body-parser`'s limits/guards)
- `text/*` handling and content-type matching
- `OPTIONS` / `TRACE` bodyless semantics (only skips `GET` and `HEAD`)
- Error status codes and `nextrush.error.v1` envelopes

As a result, controller tests can pass against `createTestModule()` while production applications without `bodyParser()` (or with rejecting/strict options) fail with `415` or `undefined` bodies.

## 2. Proposal

In `@nextrush/testing` `2.0.0`:

1. **Remove the hand-rolled auto-parser** from `TestModule.compile()` (`packages/testing/src/test-module.ts:193–233`).
2. **Add an explicit `bodyParser` option** (off by default) on `TestModuleConfig`:
   - `bodyParser?: boolean | BodyParserOptions`
   - When `true`, mounts `bodyParser()` from `@nextrush/body-parser`.
   - When an options object is passed, mounts `bodyParser(options)` directly.
   - When omitted or `false`, no parser is registered automatically — matching `createApp()` in production.
3. **Dependency graph verification:** `@nextrush/body-parser` runtime dependencies are leaf packages only (`@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/types`), and its `devDependencies` (`@nextrush/core`, `@nextrush/router`) do not depend on `@nextrush/testing`. Adding `@nextrush/body-parser` to `@nextrush/testing` keeps the workspace DAG acyclic (`testing -> body-parser -> {core, router}`). Confirm via `pnpm validate:architecture-boundaries` when implementing.

## 3. Compatibility & Migration

- **Breaking change** for `@nextrush/testing` callers that relied on implicit body parsing without mounting `bodyParser()`.
- **Migration path:**
  - Tests exercising JSON/form/multipart parsing pass `bodyParser: true` (or `middlewares: [bodyParser(opts)]`) to `createTestModule(...)`.
  - Update `packages/testing/src/__tests__/test-module.test.ts` and `http-query-method.test.ts` alongside `packages/testing/README.md` and `ARCHITECTURE.md`.
- **Release vehicle:** Ship as `@nextrush/testing` `2.0.0` (independent version train; outside the 8-package fixed group) with a dedicated changeset.

## 4. Implementation status

Source now matches the proposal: `TestModule.compile()` mounts `@nextrush/body-parser` only when `bodyParser` is `true` or an options object (`packages/testing/src/test-module.ts`). The published package version is still `1.0.6`. The major bump to `2.0.0` is requested by `.changeset/testing-v2-explicit-body-parser.md` and has not been applied.
