# Public Surface Lock Specification Delta

## ADDED Requirements

### Requirement: `@nextrush/types/executor` subpath export and `@nextrush/core` re-export continuity are locked and bundle-isolated

`@nextrush/types` SHALL expose a dedicated `"./executor"` subpath export whose runtime and type surfaces are locked alongside its root `.` barrel, `@nextrush/core` MUST continue exporting all existing middleware and stage-executor symbols verbatim without breaking changes, and packaging MUST prevent executor code from bleeding into `di-leaf` or duplicating shared root helpers across multi-entry builds.

#### Scenario: Surface-lock tests and package export validators enforce exact root and `./executor` exports alongside `@nextrush/core` continuity
- **GIVEN** the built ESM bundles, TypeScript declarations, and `package.json` `exports` maps of `@nextrush/types` and `@nextrush/core`
- **WHEN** public-surface lock tests and package-export validators (`publint` and `attw`) execute
- **THEN** `@nextrush/types` locks both its root `.` primitives (`isThenable`, shared protocol symbols, and canonical helpers) and its `"./executor"` subpath (`compose`, `composePipeline`, `flattenMiddleware`, `isMiddleware`, `compileStageExecutor`, `compileSlotWithPrefix`, `wrapMountedExecutor`, `resetRouteMiss404`, `classifyStageKind`, `tagStage`, `rejectMultipleNext`, `rejectSyncError`, `MULTIPLE_NEXT_MESSAGE`, and associated types), and `@nextrush/core` retains every pre-existing executor and middleware export verbatim

#### Scenario: Multi-entry `@nextrush/types` packaging isolates `di-leaf` and prevents duplicate shared helper chunks
- **GIVEN** a production build of `@nextrush/types` consumed by `@nextrush/di` (root `.` only), `@nextrush/router` (root `.` + `./executor`), and `@nextrush/core` (root `.` + `./executor`)
- **WHEN** bundle-size validation builds and inspects `di-leaf`, `router-leaf`, `edge-core-router`, and `node-root`
- **THEN** `di-leaf` contains zero executor code from `@nextrush/types/executor`, shared root helpers are not duplicated into both entry chunks when a consumer imports both `.` and `./executor`, and every measured bundle target stays within its declared budget
