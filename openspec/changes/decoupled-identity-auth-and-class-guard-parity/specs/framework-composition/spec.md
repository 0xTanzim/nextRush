## ADDED Requirements

### Requirement: Identity packages live under `packages/identity/*` with L1 purity and zero core bundle bloat
The workspace (`pnpm-workspace.yaml`) SHALL group identity packages under `packages/identity/*`, placing `@nextrush/auth` at `packages/identity/auth`. `@nextrush/auth` SHALL declare `"sideEffects": false`, expose tree-shakeable ESM subpaths with optional peers, add `0 B` to `@nextrush/core`, introduce zero dependency cycles (including `devDependencies`), and be enforced as L1-pure via `PORTABLE_DIRS`.

#### Scenario: Installing or bundling core NextRush without importing `@nextrush/auth` incurs zero auth bytes and zero peer install requirements
- **GIVEN** the workspace after adding `packages/identity/auth` and registering `packages/identity/*`
- **WHEN** `pnpm validate:v5-invariants`, `pnpm validate:architecture-boundaries`, `pnpm validate:manifest-composition`, `pnpm validate:package-registry`, and `pnpm validate:bundle-size --json` execute
- **THEN** all validators SHALL pass with `0` violations, `packages/identity/auth/src` and `dist/` SHALL pass `l1-node-import` and `l1-dist-node-import`, `@nextrush/core` (`core-only`) SHALL show `0 B` growth, and zero workspace dependency cycles SHALL exist

---

### Requirement: Optional `nextrush/auth` peer subpath provides runtime-aware missing-peer guidance
`nextrush` SHALL declare `@nextrush/auth` as an optional peer dependency and expose an optional `./auth` subpath (`nextrush/auth`) with `0 B` root impact. Importing `nextrush/auth` when `@nextrush/auth` is absent SHALL fail with an actionable `NextRushError` naming `@nextrush/auth` and the active package manager's install command (`pnpm`/`bun`/`yarn`/`npm`).

#### Scenario: Missing optional `@nextrush/auth` peer emits runtime-aware install guidance while functional root stays unaffected
- **GIVEN** a project with `nextrush` installed and `@nextrush/auth` absent under `npm_config_user_agent=bun/1.5.0`
- **WHEN** code imports `nextrush` root (`.`) and then attempts to import `nextrush/auth`
- **THEN** `nextrush` root SHALL work normally with zero auth bytes, and `nextrush/auth` SHALL fail with an actionable `NextRushError` naming `@nextrush/auth` and `bun add @nextrush/auth`

---

### Requirement: Better Auth session resolution and endpoint mounting are separate exports
`@nextrush/auth/better-auth` SHALL separate session-to-`AuthContext` resolution (`betterAuthProvider(auth, options?)`) from mounting Better Auth's own authentication HTTP endpoints (`mountBetterAuth(app, auth, prefix)`), so applications can resolve sessions without coupling route mounting or body-parser lifecycles.

#### Scenario: Session provider resolves Better Auth sessions without mounting auth endpoints
- **GIVEN** a Better Auth instance passed to `betterAuthProvider(auth)` on a protected API router
- **WHEN** an authenticated request arrives at `/api/items` without calling `mountBetterAuth`
- **THEN** `betterAuthProvider` SHALL resolve `auth.api.getSession({ headers })` into a frozen `AuthenticatedAuthContext` without registering `/api/auth/*` routes
