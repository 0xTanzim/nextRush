## ADDED Requirements

### Requirement: Publishable packages never reuse an already-published version for changed behavior
Before publishing a NextRush package whose runtime behavior or public types differ from the currently published npm version, its manifest version MUST be incremented via Changeset so consumers and lockfiles never resolve two different implementations under the same version string. Specifically, `@nextrush/validation` MUST be bumped past `1.1.2` before publishing the callable-schema and message-preservation fixes.

#### Scenario: Local @nextrush/validation manifest advances beyond npm 1.1.2
- **GIVEN** npm already serves `@nextrush/validation@1.1.2` without callable-schema support while the local repository includes callable-schema and `ValidationError.message` fixes
- **WHEN** the Changeset for this change is created and validated
- **THEN** `@nextrush/validation` SHALL have a Changeset bumping it to a new version strictly greater than `1.1.2` (minor or major per semver impact of `ValidationError.message`), alongside Changesets for `@nextrush/errors` and `@nextrush/logger`

### Requirement: Companion package upgrades document breaking type boundaries across versions
NextRush release and migration documentation SHALL publish a companion-package compatibility matrix whenever a shared contract in `@nextrush/types` or `@nextrush/core` changes (including the addition of `'QUERY'` to `HttpMethod` / `CommonHttpMethod` in `@nextrush/types@4.4.0` and `@nextrush/core` structural identity across adapters and middleware), explaining how partial upgrades fail typechecking and which versions MUST be upgraded together.

#### Scenario: Consumer diagnosing mixed 4.1.0 and 4.4.0 companion type errors finds the lockstep upgrade path
- **GIVEN** a consumer upgrading `nextrush` from `4.1.0` to `4.4.0` while leaving `@nextrush/adapter-edge`, `@nextrush/logger`, `@nextrush/request-id`, or `@nextrush/helmet` on older `@nextrush/types@4.1.0` / `@nextrush/core@4.1.0` transitive versions
- **WHEN** they consult the migration / compatibility documentation
- **THEN** the table SHALL map the affected packages (`nextrush`, `@nextrush/core`, `@nextrush/types`, `@nextrush/errors`, `@nextrush/schema`, `@nextrush/validation`, `@nextrush/logger`, `@nextrush/request-id`, `@nextrush/observe`, `@nextrush/telemetry`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-edge`, `@nextrush/body-parser`, `@nextrush/helmet`) and state that mixed `HttpMethod` / `Application` versions require upgrading companion packages together and replacing `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`
