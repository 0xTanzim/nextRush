---
"@nextrush/class": patch
"@nextrush/core": patch
"@nextrush/cors": patch
"@nextrush/di": patch
"@nextrush/openapi": patch
"@nextrush/runtime": patch
---

Fix dogfood issues #176, #182, #183, #184, and #185:

- `@nextrush/class`: widen Stage 3 decorator context `metadata` for `exactOptionalPropertyTypes` (#185); throw `CLASS_METHOD_SHADOWED` with a `.fix` hint when an instance property shadows a singleton route method (#184).
- `@nextrush/di`: widen `DualClassDecorator` `context.metadata` for `exactOptionalPropertyTypes` (#185).
- `@nextrush/cors`: throw `CorsConfigError('CORS_INVALID_WILDCARD_ORIGIN')` with a credential-aware `.fix` hint when an origin array contains `'*'` (#182).
- `@nextrush/openapi`: track `input` vs `output` JSON Schema direction cleanly, guard `JSON.stringify` inside `try/catch` with `onSchemaError`, keep custom `toJsonSchema` converters 1-arg compatible, and apply `defaultErrorResponses` (`400`/`401`/`403`/`500`) after merging sibling routes (#176).
- `@nextrush/runtime`: add `AbstractContextBase.toJSON()` returning only `{ method, path, params, status }` using the live `this.status` getter so adapter-private fields never leak on serialization (#183).
- `@nextrush/core`: emit default `405 Method Not Allowed` with `Allow` (and `Accept-Query` when present) using the original-case canonical value path when a route path exists for another method (#177).
