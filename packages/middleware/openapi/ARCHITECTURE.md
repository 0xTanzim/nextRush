# @nextrush/openapi — Architecture

> Internal design of the OpenAPI 3.1 / 3.2 document generator — how route metadata flows from `app.compile()` / `INSPECT_PROVIDER` or `router.compileRoutes()` through direction-aware schema conversion, `$ref` hoisting, and coalesced caching into JSON and Swagger UI / Scalar docs.

## At a glance

|  |  |
| --- | --- |
| **Package** | `@nextrush/openapi` (`2.0.0-beta.3`) |
| **Layer** | `middleware` (leaf renderer over the Route Metadata System) |
| **Depends on** | `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage-meta`, `@nextrush/types` (zero third-party runtime dependencies; `zod` / `@valibot/to-json-schema` are optional dynamic imports) |
| **Depended on by** | Application code calling `mountOpenApi(app, opts)` or `app.use(openapi(opts))`; `apps/website/scripts/generate-openapi.ts` imports `generateDocument()` at docs build time |
| **Public entry** | `src/index.ts` (barrel — exports only) |
| **Internal modules** | 6 files (excl. tests, 1,751 LOC total) — `index.ts` (18 LOC), `types.ts` (145 LOC), `json-schema.ts` (112 LOC), `docs-ui.ts` (110 LOC), `middleware.ts` (248 LOC), `generate.ts` (1,118 LOC) |
| **On the request hot path?** | Only for the exact spec and docs paths it intercepts; generation runs at most once per instance (coalesced via `pendingSpec`), and every other request in middleware mode is a method/path check before calling `next()` |
| **Runtime coupling** | None — zero `node:*` imports; optional dynamic `import()` for converter packages degrades safely to `{}` |
| **State model** | Per-instance closure state in `createOpenApiHandlers()`: `cachedSpec` (`{ json, etag }`), `pendingSpec` (in-flight coalescing promise), and `cachedStaticDocsHtml` |

## Responsibilities

**This package owns:**

- Transforming `CompiledRouteIR[]` into an OpenAPI `3.1.0` or `3.2.0` document (`generateDocument()`) as a pure function with no I/O
- Reading route IR from either a single `router` or a full `app` (including unbaked mounts and `:param<constraint>` mount prefixes via `HOST_INSPECTION_PORT` + `INSPECT_PROVIDER`)
- Direction-aware Standard Schema → JSON Schema conversion (`input` for request targets, `output` for response targets) and safe fallback
- Recursive `"$ref": "#"` and `#/$defs/*` hoisting into `components.schemas` with collision-safe names
- Operation hygiene: `isAnyMethod` expansion, omitting `requestBody` on `get`/`head`/`options`, forbidden header filtering, `allOf` query/header extraction, `authPolicy` → `security`/`401`/`403` mapping, segment-safe `exclude`, and non-lossy `mergeOperations()`
- Serving the serialized spec with weak `ETag`, `304 Not Modified`, and `HEAD` support
- Serving Swagger UI, Scalar, `'none'`, or custom docs HTML with CSP `nonce` validation and default CSP header emission

**This package does NOT own:**

- Collecting `CompiledRouteIR`s from registered routes → `@nextrush/router` / `@nextrush/core`
- Populating `request`/`responses`/`authPolicy` metadata → `@nextrush/validation`, `@nextrush/router` (`endpoint()`), `@nextrush/class` (`@Validate`, `@Returns`, `@Endpoint`, `@Public`, `@AuthPolicy`)
- Runtime validation of requests or responses → `@nextrush/validation`
- Middleware composition engine → `@nextrush/core`

## Non-goals

The package intentionally does not:

- Validate the emitted document against the full OpenAPI 3.1/3.2 JSON Schema meta-schema at runtime — `OpenApiDocument` stays `Record<string, unknown>`
- Bundle any schema-converter library (`zod` and `@valibot/to-json-schema` are loaded via variable-specifier dynamic `import()`)
- Invalidate the cached spec after dynamic post-startup route registration

## Constraints

- **Runtime-independent** — zero `node:*` imports
- **Zero third-party runtime dependencies** — workspace packages only; converter packages are optional dynamic imports
- **Pure generator decoupled from live routers/apps** — `generateDocument()` accepts `readonly CompiledRouteIR[]`
- **Never crash generation on unconvertible schemas** — thrown errors trigger `onSchemaError` (when configured) and degrade to `{}`; unknown/missing converters return `{}`
- **Public API sealed** — locked by `__tests__/public-surface.test.ts` (ADR-0005)

## Position in the package hierarchy

```mermaid
flowchart TB
    types["@nextrush/types"] --> errors["@nextrush/errors"]
    types --> httpCodec["@nextrush/http-codec"]
    types --> schema["@nextrush/schema"]
    types --> stageMeta["@nextrush/stage-meta"]
    errors --> THIS["@nextrush/openapi — this package"]:::here
    httpCodec --> THIS
    schema --> THIS
    stageMeta --> THIS
    types --> THIS
    appOrRouter["app.compile() / router.compileRoutes()"] -.->|"runtime IR read"| THIS
    classDef here fill:#2563eb,color:#fff,stroke:#1e40af;
```

## Module structure

```text
src/
├── index.ts        # Public API barrel (5 runtime exports, 14 type exports)
├── types.ts        # Public option and document contracts
├── middleware.ts   # openapi(), mountOpenApi(), caching, ETag/304/HEAD, CSP nonce handling
├── generate.ts     # generateDocument(), SchemaRegistry, ref hoisting, authPolicy & merge logic
├── json-schema.ts  # defaultConvert(schema, io), vendor dispatch, stripNestedDollarSchema()
└── docs-ui.ts      # swaggerUiHtml(), scalarUiHtml(), renderDocsHtml()
```

### Module responsibilities

| Module | Responsibility |
| ------ | -------------- |
| `types.ts` | Public option/data contracts (`OpenApiOptions`, `OpenApiMountOptions`, `OpenApiGeneratorOptions`, `OpenApiDocument`, etc.). |
| `middleware.ts` | Handler factory (`createOpenApiHandlers()`), `openapi()` middleware, `mountOpenApi()` registrar (`visibility: 'internal'`), coalesced `pendingSpec`, weak `ETag`/`304`/`HEAD`, and CSP nonce validation/header emission. |
| `generate.ts` | Route IR collection (`collectRoutesFromApp()`), path/constraint parsing, `SchemaRegistry` (`(schema, io)` caching, recursive `"$ref": "#"` and `#/$defs/*` hoisting), `buildOperation()`, `buildResponses()`, `mergeOperations()`, `authPolicy` bridge, `OpenApiConfigError`, and OpenAPI `3.1.0`/`3.2.0` selection. |
| `json-schema.ts` | Direction-aware `defaultConvert(schema, io)` (native Standard Schema `jsonSchema`, ArkType, dynamic `zod`/`@valibot/to-json-schema`), module promise caching with rejection cleanup, and `stripNestedDollarSchema()` (strips nested `$schema` and prototype-pollution keys). |
| `docs-ui.ts` | Swagger UI and Scalar HTML renderers with context-appropriate escaping (`escapeHtml` for HTML text/attributes, `safeJsonLiteral` for inline JS strings), `assetsBaseUrl`, SHA-384 SRI (`integrity` + `crossorigin="anonymous"`) on default CDN assets, and `nonce` attributes on external and inline `<script>` tags. |

## Component relationships

```mermaid
graph TD
    MW["middleware.ts: openapi() / mountOpenApi()"] --> Handlers["createOpenApiHandlers()"]
    Handlers --> SpecCache["cachedSpec / pendingSpec"]
    Handlers --> HtmlCache["cachedStaticDocsHtml"]
    Handlers --> Gen["generate.ts: generateDocument()"]
    Handlers --> UI["docs-ui.ts: renderDocsHtml()"]
    Gen --> Collect["collectRoutesFromApp()"]
    Gen --> Reg["SchemaRegistry (direction-aware + $ref/$defs hoist)"]
    Gen --> Ops["buildOperation() / mergeOperations()"]
    Reg --> Conv["json-schema.ts: resolveConverter()"]
    Conv --> Default["defaultConvert(schema, io)"]
    Conv --> Override["caller toJsonSchema"]
    Default --> Native["Standard Schema jsonSchema[io]"]
    Default --> Ark["schema.toJsonSchema()"]
    Default --> FreeFn["dynamic import('zod' | '@valibot/to-json-schema')"]
    UI --> Swagger["swaggerUiHtml()"]
    UI --> Scalar["scalarUiHtml()"]
```

## Request, generation, and caching sequence

```mermaid
sequenceDiagram
    participant Client
    participant Handler as serveSpec()
    participant Source as app / router
    participant Gen as generateDocument()
    participant Reg as SchemaRegistry
    participant Conv as defaultConvert(schema, io)

    Client->>Handler: GET /openapi.json
    alt cachedSpec hit
        Handler->>Client: 200 JSON + ETag (or 304 on If-None-Match / empty HEAD)
    else cold start (cachedSpec miss)
        Handler->>Handler: reuse or create pendingSpec
        Handler->>Source: compile() + INSPECT_PROVIDER / compileRoutes()
        Source-->>Handler: CompiledRouteIR[]
        Handler->>Gen: generateDocument(routes, options)
        loop each non-internal, non-excluded route
            Gen->>Reg: register request schemas (io='input')
            Reg->>Conv: convert(schema, 'input')
            Gen->>Reg: register response schemas (io='output')
            Reg->>Conv: convert(schema, 'output')
            Gen->>Gen: hoist root self-ref & #/$defs into components.schemas
            Gen->>Gen: apply authPolicy, filter forbidden headers, merge siblings
        end
        Gen-->>Handler: OpenAPI 3.1.0 / 3.2.0 document
        Handler->>Handler: JSON.stringify + computeWeakEtag -> cachedSpec
        Handler->>Client: 200 JSON + ETag
    end
```

## State ownership

| Owner | State | Scope |
| ----- | ----- | ----- |
| `cachedSpec` | `{ json: string; etag: string } \| undefined` | Per `openapi()` / `mountOpenApi()` instance; written once on first success |
| `pendingSpec` | `Promise<{ json, etag }> \| undefined` | Per instance while cold-start generation is in flight; cleared on rejection so callers can retry |
| `cachedStaticDocsHtml` | `string \| undefined` | Per instance when rendering built-in UI without a per-request CSP nonce |
| `MODULE_CACHE` (`json-schema.ts`) | `Map<string, Promise<unknown>>` | Module-level cache of dynamic converter imports; failed imports evict themselves |

## Trust boundaries & security

- Route metadata is trusted application configuration; client request data never enters `generateDocument()`.
- `stripNestedDollarSchema()` removes nested `$schema` keywords and blocks `__proto__`, `constructor`, and `prototype` keys before inserting converted schemas into the output document.
- `docs-ui.ts` escapes HTML text/attributes via `escapeHtml()` and JS string literals via `safeJsonLiteral()` (neutralizing `<`, `>`, `\u2028`, `\u2029`).
- `serveDocs()` validates CSP nonces (`/^[A-Za-z0-9+/=_-]+$/`) **before** calling `renderDocsHtml()`, attaches `nonce` to both external and inline `<script>` tags, and includes a cross-origin `assetsBaseUrl`'s `origin` in the default `Content-Security-Policy` header when no CSP header was already set.
- `mountOpenApi()` marks its routes with `visibility: 'internal'` and `authPolicy: options.authPolicy ?? 'public'`, preventing self-inclusion in the generated spec.

## Testing strategy

9 test files under `src/__tests__/`:

- `generate.test.ts` — core document generation, `info`, `operationId`, path/query/body/response shaping, `isAnyMethod` expansion, `3.1.0`/`3.2.0` selection
- `spec-compliance-and-parities.test.ts` — direction-aware `input`/`output` conversion, recursive `"$ref": "#"` & `#/$defs` hoisting, `GET`/`HEAD`/`OPTIONS` `requestBody` omission, forbidden header filtering, segment-safe `exclude`, `allOf` query/header extraction, `authPolicy` bridge, unbaked mount prefix constraints, and non-lossy `mergeOperations()`
- `enterprise-ir-and-mount.test.ts` — `mountOpenApi()`, `app` inspection (baked + unbaked mounts), `servers`/`tags`/`securitySchemes`/`defaultErrorResponses`, `ETag`/`304`/`HEAD`, coalesced concurrency
- `json-schema.test.ts` — native Standard Schema, Zod v4, unknown vendor fallback, `stripNestedDollarSchema()`
- `docs-ui.test.ts` — Swagger UI rendering and JS-string vs HTML escaping
- `security-middleware.test.ts` — CSP nonce validation/header emission, `assetsBaseUrl`, XSS safety
- `security-no-leak.test.ts` — internal route omission and prototype-pollution guards
- `adversarial-overhaul.test.ts` — adversarial inputs and edge cases
- `public-surface.test.ts` — sealed runtime (5) and type-only (14) export lock

## References

- **README:** [`./README.md`](./README.md)
- **ADR:** [`ADR-0005 — package tiers & sealed surface`](https://github.com/0xTanzim/nextRush/blob/main/docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md)
- **Route Metadata System contract:** `packages/types/src/route-metadata.ts`
- **Dogfooding consumer:** [`apps/website/scripts/generate-openapi.ts`](../../../apps/website/scripts/generate-openapi.ts)
