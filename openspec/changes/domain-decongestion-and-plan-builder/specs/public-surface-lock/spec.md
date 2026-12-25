# Delta Spec: public-surface-lock

## ADDED Requirements

### Requirement: New foundational packages lock their root and subpath export surfaces
Every newly introduced publishable foundational package (`@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage` including `./meta` and `./exec`, and `@nextrush/core/manifest`) SHALL ship a surface-lock test verifying both its runtime `Object.keys()` surface and its exported TypeScript types.

#### Scenario: Unintended export added to `@nextrush/stage/meta` fails the surface lock
- **WHEN** an unapproved function or constant is exported from `@nextrush/stage/meta`
- **THEN** `packages/stage/src/__tests__/public-surface.test.ts` fails and names the unexpected export
