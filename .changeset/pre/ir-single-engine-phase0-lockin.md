---
"@nextrush/types": patch
"@nextrush/core": patch
"@nextrush/runtime": patch
---

Harden and lock in Phase 0 compiled-dispatch, security, and cross-runtime parity:

- **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Single-pass `matchRouteId` evaluation in interleaved mount guards with fail-closed dot-segment `400` rejection and stack-local context restoration on unowned routes, mod-32 static GET/POST length pre-filtering, `CompiledSlot.directHandlerOnly` metadata for lean single-handler routes, and `Accept-Query` / primary-router precedence alignment in the fallback structural matcher.
- **Runtime (`@nextrush/runtime`)**: Bypass redundant slot wrappers on `directHandlerOnly` Bun native routes while arming the native deadline on synchronous throws, validate native param segments (prior to `#`) against dot-segment normalization while delegating fragment/double-encoded URLs consistently to fallback handling, reclaim unused `WebContextBase._cold[3]` for `cachedUrl`, and simplify `parseQueryRange` into a prototype-safe single `while` loop using `Reflect.set`.
