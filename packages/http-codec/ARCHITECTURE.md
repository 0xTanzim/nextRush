# @nextrush/http-codec Architecture

## Purpose

`@nextrush/http-codec` is an L0 runtime leaf package owning portable wire, HTTP, network, encoding, stream-bounding, and prototype-safe descriptor utilities across NextRush.

## Layer and Dependency Rules

- **Layer:** L0 (depends only on `@nextrush/types` via type-only imports).
- **LOC budget:** Strictly `<= 1,000` non-test lines across `src/`.
- **Runtime portability:** Zero `node:*` imports; Web APIs only.

```mermaid
graph TD
  types["@nextrush/types (L0, type-only)"]
  codec["@nextrush/http-codec (L0)"]
  codec -->|import type| types
```
