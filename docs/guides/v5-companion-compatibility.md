# NextRush v5 Companion Compatibility & Upgrade Guide

When upgrading `nextrush` across minor/major lines (especially `4.1.x` to `4.4.x` / `v5`), upgrade companion packages **together** so every middleware and adapter resolves one consistent `@nextrush/types` and `@nextrush/core` version.

## Why partial upgrades break TypeScript

1. **`HttpMethod` union changes (`'QUERY'`):** `@nextrush/types@4.4.0` added `'QUERY'` to `HttpMethod` and `CommonHttpMethod`. Leaving older middleware on `@nextrush/types@4.1.x` triggers `Type '"QUERY"' is not assignable to type 'HttpMethod'`.
2. **Structural `Application` identity:** Mixing `@nextrush/core@4.4.0` with an adapter pinned to `@nextrush/core@4.1.x` produces incompatible `Application` types across `createApp()` and adapter entrypoints.
3. **Removed `@nextrush/timer`:** `@nextrush/timer` was hard-removed in v5 (`RFC-055` / `ADR-0041`). Its last npm version (`1.0.2`) pins `@nextrush/types@^4.1.0`, dragging a stale duplicate copy into lockfiles.

## Companion package baseline (local v5 tree)

| Package | Version | Notes |
| --- | --- | --- |
| `nextrush` | `4.4.0` | Meta-package |
| `@nextrush/core` | `4.4.0` | Inline route contracts use `ValidationError` default issue formatting |
| `@nextrush/types` | `4.4.0` | Includes `'QUERY'` in `HttpMethod` / `CommonHttpMethod` |
| `@nextrush/errors` | `4.4.0` | Next release bumps major (`ValidationError.message` default, `formatIssues()`, `mapError`, `handlers` widening, `notFoundHandler({ render })`, `readActiveRequestId()`) |
| `@nextrush/schema` | `1.0.0` | Internal/workspace L1 hub; adds `runStandardSchemaSnapshot()` (not yet published to npm) |
| `@nextrush/validation` | `1.1.2` (bumped via Changeset) | Never reuse `1.1.2` for changed code; adds real `arktype@3.0.11` conformance (`devDependency` only) and preserves `err.message` on `errorStatus` remap |
| `@nextrush/logger` | `2.0.1` | Next release bumps minor (`state -> header -> mint` correlation continuity via `ctx.state[stateKey]`) |
| `@nextrush/request-id` | `1.0.2` | Pairs cleanly with `@nextrush/logger`, `errorHandler()`, and `notFoundHandler()` |
| `@nextrush/observe` | `1.0.0` | Wraps `@nextrush/telemetry` |
| `@nextrush/telemetry` | `1.0.2` | Replaces removed `@nextrush/timer` (`responseTime()`, `serverTiming()`) |
| `@nextrush/adapter-nextjs` | `1.2.1` | Upgrade in lockstep with `nextrush` / `@nextrush/core` |
| `@nextrush/adapter-edge` | `1.1.3` | Upgrade in lockstep with `nextrush` / `@nextrush/core` |
| `@nextrush/body-parser` | `4.3.0` | Upgrade in lockstep with `@nextrush/types` |
| `@nextrush/helmet` | `4.0.2` | Upgrade in lockstep with `@nextrush/types` |
| `@nextrush/timer` | **Removed** | Replace with `responseTime()` / `serverTiming()` from `@nextrush/telemetry` or `@nextrush/observe` |

## Release checklist item (maintainer)

```bash
npm deprecate @nextrush/timer "Removed in NextRush v5 — use responseTime() / serverTiming() from @nextrush/telemetry or @nextrush/observe."
```
