# @nextrush/schema Architecture

## Purpose

`@nextrush/schema` is an L1 domain leaf encapsulating Standard Schema v1 runtime validation, prototype-safe descriptor extraction, and immutable wrapper freezing.

## Layer and Dependency Rules

- **Layer:** L1 (depends on `@nextrush/http-codec` and type-only `@nextrush/types`).
- **LOC budget:** Strictly `<= 250` non-test lines across `src/`.
- **Runtime portability:** Zero `node:*` imports.

```mermaid
graph TD
  types["@nextrush/types (L0, type-only)"]
  codec["@nextrush/http-codec (L0)"]
  schema["@nextrush/schema (L1)"]
  schema --> codec
  schema -->|import type| types
```
