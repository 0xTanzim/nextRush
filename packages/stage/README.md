# @nextrush/stage

Portable L1 middleware composition, unrolled fastpaths, stage execution compiler, and handler return settlement for NextRush.

## Installation

```bash
pnpm add @nextrush/stage
```

## Subpaths

- `@nextrush/stage/exec` (and root `@nextrush/stage`) — `compose`, `composePipeline`, `compileStageExecutor`, `compileSlotWithPrefix`, `settleHandlerReturn`, `RESOLVED_PROMISE`, `toStageIR`, `verifyRouteSecurityPolicy`, `resetRouteMiss404`, `isMiddleware`, `flattenMiddleware`
- `@nextrush/stage/meta` — re-exports `@nextrush/stage-meta` for execution-layer consumers. Middleware packages should depend directly on `@nextrush/stage-meta` and never on `@nextrush/stage`.
