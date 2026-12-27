# @nextrush/stage Architecture

## Purpose

`@nextrush/stage` owns the request pipeline execution engine: Koa-style onion composition with unrolled 0..4 fast paths, bitmask cursor dispatch, direct non-onion stage execution, mounted path-stripping wrappers, security policy verification, and handler return-value settlement.

## Layer and Dependency Rules

- **Layer:** L1 (depends on `@nextrush/stage-meta`, `@nextrush/errors`, `@nextrush/http-codec`, and type-only `@nextrush/types`).
- **Consumer rule:** Middleware packages (`packages/middleware/*`) are forbidden from depending on `@nextrush/stage`; they import metadata helpers from `@nextrush/stage-meta`.

```mermaid
graph TD
  types["@nextrush/types (L0, type-only)"]
  codec["@nextrush/http-codec (L0)"]
  meta["@nextrush/stage-meta (L0)"]
  errors["@nextrush/errors (L1)"]
  stage["@nextrush/stage (L1)"]
  stage --> meta
  stage --> errors
  stage --> codec
  stage -->|import type| types
```
