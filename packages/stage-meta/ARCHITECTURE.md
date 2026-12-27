# @nextrush/stage-meta Architecture

## Purpose

`@nextrush/stage-meta` is the L0 metadata leaf for middleware and stage descriptors. Separating it from `@nextrush/stage` keeps middleware bundles free of pipeline execution code and prevents a workspace dependency cycle with `@nextrush/errors` (`errorHandler()` stamps `MIDDLEWARE_META` and `SECURITY_AUDIT`).

## Descriptor Storage

`defineMiddleware` stores immutable `StageDescriptor` records in a module-scoped `WeakMap<Middleware, StageDescriptor>` guarded by a single versioned symbol (`Symbol.for('nextrush.stage.descriptor.v1')`) for dual-bundle safety, while stamping the canonical stage metadata symbols for compiler and audit consumers.

```mermaid
graph TD
  types["@nextrush/types (L0, type-only)"]
  codec["@nextrush/http-codec (L0)"]
  meta["@nextrush/stage-meta (L0)"]
  errors["@nextrush/errors (L1)"]
  stage["@nextrush/stage (L1)"]
  meta --> codec
  meta -->|import type| types
  errors --> meta
  stage --> meta
  stage --> errors
```
