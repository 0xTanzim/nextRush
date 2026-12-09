# ADR-0001 — Zero-Reflection Decorator Dialect Support (TC39 Stage 3 & Legacy)

**Status:** Accepted (Modernized 2026-12 for zero-reflection in-house DI)
**Primary group:** `class-runtime`
**Date:** 2026-07-08 (modernized 2026-12)
**Deciders:** NextRush Core Team
**Packages affected:** `@nextrush/di`, `@nextrush/class`, `@nextrush/dev`, `nextrush` (meta)
**Related:** `docs/RFC/class-runtime/006-di-container-ownership.md`, `docs/adr/class-runtime/ADR-0004-application-graph-reflection-boundary.md`

---

## Context

The class-based half of NextRush (`@Controller`, `@Get`/`@Post`, `@Body`/`@Param`, `@Service`, `@UseGuard`, and constructor injection) originally relied on TypeScript's legacy `experimentalDecorators` + `emitDecoratorMetadata` + `reflect-metadata` + `tsyringe`.

To eliminate runtime reflection overhead, `reflect-metadata` supply-chain coupling, and bundler incompatibilities (`esbuild`, `tsx`, bare `tsc` without metadata emission), NextRush replaced `tsyringe` and `reflect-metadata` with `@nextrush/di` — a 100% in-house, zero-dependency DI container.

## Decision

**NextRush supports both TC39 Stage 3 decorators and legacy `experimentalDecorators` without requiring `emitDecoratorMetadata` or `reflect-metadata`.**

Dependencies are declared via any of:
1. `static readonly inject = [...] as const` on classes.
2. `@inject(token)` parameter/field markers.
3. `createToken<T>()` typed injection tokens.
4. `@nextrush/dev` SWC AST synthesis at dev/build time.

Neither `reflect-metadata` nor `emitDecoratorMetadata` is required at runtime or install time.

## Consequences

### Consumer impact (the setup contract)

1. Applications using `nextrush/class` do **not** need to install or import `reflect-metadata`.
2. Both TC39 Stage 3 decorators and legacy `experimentalDecorators` work out of the box without `emitDecoratorMetadata`.
3. Transpile-only tools (`esbuild`, `tsx`, `bun`, `swc`) work cleanly when using explicit `static readonly inject`, `@inject(token)`, `createToken<T>()`, or `@nextrush/dev` SWC AST synthesis.
4. The purely functional API (`createApp`, `createRouter`, middleware) carries **zero** class, DI, or `reflect-metadata` dependencies; `nextrush/class` and `nextrush/cls` are optional peer-guarded subpaths.

### Supported-lifetime commitment

Both TC39 Stage 3 and legacy `experimentalDecorators` are supported without `emitDecoratorMetadata`. Projects migrating away from `emitDecoratorMetadata` can adopt `static readonly inject`, `@inject(token)`, `createToken<T>()`, or `@nextrush/dev` SWC AST synthesis incrementally.

## Alternatives considered

- **Require `experimentalDecorators` + `emitDecoratorMetadata` + `reflect-metadata` permanently.** Rejected: couples users to a deprecated TypeScript flag, breaks transpile-only toolchains, and pulls `reflect-metadata` + `tsyringe` into every class install.
- **Drop decorators for a typed functional-builder API.** Rejected: functional `nextrush` already serves builder-style users; `nextrush/class` preserves NestJS-familiar ergonomics with zero reflection.
