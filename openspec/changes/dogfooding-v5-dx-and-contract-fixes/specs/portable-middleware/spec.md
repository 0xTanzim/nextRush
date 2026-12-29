## ADDED Requirements

### Requirement: Validation middleware verifies real callable Standard Schema libraries without unsafe casts
`@nextrush/validation` SHALL maintain real conformance tests (using `arktype` strictly as a `devDependency`, never a runtime or peer dependency) exercising callable Standard Schema functions across `body`, `query`, `params`, transformed/piped outputs, narrowing predicates, invalid payloads, and compile-time TypeScript inference with zero `as unknown as StandardSchemaV1` casts, while keeping `@nextrush/validation` and `@nextrush/types` free of `node:*`, `Bun`, `Deno`, or `process` imports.

#### Scenario: Real ArkType callable schemas validate and infer types across body, query, and params
- **GIVEN** real `arktype` schemas using `type(...)` for `body`, `query`, and `params` (including a transform/pipe and a narrow refinement)
- **WHEN** `validate({ body, query, params })` executes inside a real `app.fetch()` request pipeline for both valid and invalid payloads
- **THEN** valid requests SHALL succeed with transformed values available on `validated(ctx)` and `ctx.body` (and compile cleanly without casts), and invalid requests SHALL reject with `ValidationError` containing mapped `body.*`, `query.*`, and `params.*` issues and an issue-derived message

#### Scenario: Edge portability and runtime dependency footprint remain unchanged
- **GIVEN** `arktype` added to `packages/middleware/validation/package.json` `devDependencies`
- **WHEN** manifest checks, bundle-size validation, and portability guards run
- **THEN** `arktype` SHALL NOT appear in `dependencies`, `peerDependencies`, or built `dist/` output, and `@nextrush/validation` SHALL remain `edge-safe` with zero `node:*` imports
