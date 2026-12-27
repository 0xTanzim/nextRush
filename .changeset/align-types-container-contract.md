---
"@nextrush/types": major
---

Align `@nextrush/types` DI container contracts (`Constructor`, `AbstractConstructor`, `Token`, `ClassProvider`, `FactoryProvider`, `RegisterOptions`, `Container`, and supporting compiled/inspection/lifecycle types) with `@nextrush/di` as a single source of truth. `@nextrush/di` now re-exports these types directly from `@nextrush/types` while keeping `@nextrush/types` strictly zero-runtime-export (`CONTAINER` remains owned by `@nextrush/di`).

### Breaking Changes

- `Constructor<T>` parameters narrowed from `unknown[]` to `never[]` (matching `@nextrush/di`).
- `Token<T>` now includes `AbstractConstructor<T>`.
- `ClassProvider`, `FactoryProvider`, and `RegisterOptions` properties are now `readonly`; `FactoryProvider.inject` accepts `readonly DependencySpec[]`; `RegisterOptions` includes `multi?: boolean`.
- `Container.register(...)` returns `this` instead of `void`; `Container.isRegistered(token: Token)` replaces the unused type parameter; `Container.compile(options?: CompileOptions): CompiledContainer` is now required on the interface.
