## ADDED Requirements

### Requirement: Multi-guard class routes preserve per-guard trace attribution and opaque-guard soundness
`@nextrush/class` lowered compilation SHALL emit one named `StageKind.GUARD` stage per `@UseGuard(...)` entry (stamping `MIDDLEWARE_NAME_KEY`, `StageEffects`, and `SecurityCapabilities` individually). `@nextrush/ax` `trace()` SHALL report the exact blocking guard name, and `doctor()` SHALL still emit `NR_SEC_OPAQUE_GUARD` for any untagged guard paired with a tagged guard.

#### Scenario: Tagged AuthN guard paired with an untagged custom guard still flags the untagged guard in AX doctor and names culprits in trace
- **GIVEN** a class controller route decorated with `@UseGuard(AuthNGuard, MysteryCustomGuard)` where `AuthNGuard` carries `StageEffects.ENFORCES_AUTHN` and `MysteryCustomGuard` carries zero stage effects
- **WHEN** `doctor(app, { profile: 'strict-api' })` and `trace(app, '/items', { method: 'POST' })` run
- **THEN** `doctor()` SHALL emit `NR_SEC_OPAQUE_GUARD` pinpointing `MysteryCustomGuard` by stage index and name (not suppressed by `AuthNGuard`'s bitmask), and `trace()` SHALL report individual guard hop names and exact blocking `culprit`

---

### Requirement: AX security diagnostics state capability-declaration boundaries honestly
Documentation, skills, and AX diagnostic prose for `@nextrush/auth` and `@nextrush/ax` SHALL distinguish declared security capabilities (`ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `SecurityCapabilities`), missing coverage, opaque guards, and track parity from mathematical proof of authorization callback business logic.

#### Scenario: Permissive tagged authorization callback is classified honestly as declared capability without opaque-guard warning
- **GIVEN** a mutating route protected by `authenticate(provider)` and `authorize(() => true)`
- **WHEN** `doctor(app, { profile: 'strict-api' })` and `matrix(app)` inspect the application
- **THEN** `doctor()` SHALL report `0` `NR_SEC_UNAUTHENTICATED_MUTATION` and `0` `NR_SEC_OPAQUE_GUARD` warnings because security capabilities are declared, while `skills/nextrush-auth/SKILL.md` and package docs SHALL explicitly warn that AX certifies declared coverage rather than proving callback predicate correctness

---

### Requirement: `errorHandler({ logMinStatus })` filters low-severity error logs using effective HTTP status
`@nextrush/errors` `errorHandler()` SHALL accept optional `logMinStatus?: number` (integer in `[100, 599]`, throwing `RangeError` if invalid, default `undefined`). Effective HTTP status (including `ValidationError` + `validationErrorStatus` and `mapError`) SHALL be computed before deciding whether to log, while still writing the HTTP response normally.

#### Scenario: `logMinStatus: 500` silences expected 4xx errors while respecting validationErrorStatus overrides
- **GIVEN** `errorHandler({ logger, validationErrorStatus: 422, logMinStatus: 423 })` and a second handler with `logMinStatus: 422`
- **WHEN** a `ValidationError` (default `400`, overridden to `422`) and an `InternalServerError` (`500`) are thrown
- **THEN** the `423` handler SHALL suppress `logger` for the `422` validation error while still writing the `422` JSON envelope, the `422` handler SHALL invoke `logger` once for the `422` validation error, and both SHALL invoke `logger` for the `500` error

---

### Requirement: `@nextrush/auth` ships a dedicated standalone Agent Skill for on-demand discovery
The repository SHALL ship a standalone Agent Skill at `skills/nextrush-auth/SKILL.md` (cross-linked from `skills/nextrush*/SKILL.md`) teaching the minimal progressive-disclosure golden path (`createAuth`, `getAuth`, `AuthenticatedAuth`) first and the low-level 4-contract primitives second, alongside adapter golden paths, `ActiveScope` and `ScopeConstraint` allowlist rules, `@Public`/`@AuthPolicy`, honest AX boundaries, and security anti-patterns without bloating core skills.

#### Scenario: Agent working on auth loads dedicated skill with source-verified golden paths
- **GIVEN** `skills/nextrush-auth/SKILL.md` and the cross-links in `skills/nextrush*/SKILL.md`
- **WHEN** documentation link checks and export-alignment checks run
- **THEN** every referenced symbol, error code, and subpath in `skills/nextrush-auth/SKILL.md` SHALL match the built `@nextrush/auth` and `@nextrush/class` `.d.ts` surfaces with zero broken links
