# @nextrush/openapi

> Zero-config OpenAPI 3.1 and 3.2 document generation for NextRush -- reads route metadata your app already produces (`validate()` schemas, `endpoint()` / `@Endpoint()` docs, `authPolicy`) and serves it as JSON (with ETag, `304`, and `HEAD`) plus Swagger UI or Scalar docs.

[![npm version](https://img.shields.io/npm/v/@nextrush/openapi.svg)](https://www.npmjs.com/package/@nextrush/openapi)
[![downloads](https://img.shields.io/npm/dm/@nextrush/openapi.svg)](https://www.npmjs.com/package/@nextrush/openapi)
[![bundle size](https://img.shields.io/bundlephobia/minzip/@nextrush/openapi.svg)](https://bundlephobia.com/package/@nextrush/openapi)
[![types](https://img.shields.io/npm/types/@nextrush/openapi.svg)](https://www.npmjs.com/package/@nextrush/openapi)
[![ESM only](https://img.shields.io/badge/module-ESM--only-blue.svg)](https://nodejs.org/api/esm.html)
[![license](https://img.shields.io/npm/l/@nextrush/openapi.svg)](https://github.com/0xTanzim/nextRush/blob/main/LICENSE)

|  |  |
| --- | --- |
| **Purpose** | Generate an OpenAPI 3.1 / 3.2 document from a NextRush app or router, coalesce and cache it, and serve it plus Swagger UI or Scalar docs |
| **Package type** | Middleware / route-metadata renderer |
| **Status** | Beta (`2.0.0-beta.3`) |
| **Included in `nextrush`?** | No -- standalone install. Not re-exported from `nextrush` or `nextrush/class`. |
| **Support tier** | Public -- middleware/registrar (stable surface) -- see [ADR-0005](https://github.com/0xTanzim/nextRush/blob/main/docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md) |
| **Maintenance** | Active |
| **Runtime** | Universal -- Node, Bun, Deno, Edge (zero `node:` imports) |
| **Requires** | Node >=24, ESM-only, TypeScript >=7.x |
| **Introduced** | v1.0.0 |

## Highlights

- Zero third-party runtime dependencies (uses only internal `@nextrush/*` workspace packages: `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage-meta`, `@nextrush/types`)
- ESM-only, tree-shakable, side-effect-free (`sideEffects: false`)
- Fully typed, strict TypeScript, zero `any`
- Direction-aware Standard Schema conversion: `input` for request body/query/params/headers, `output` for responses and response headers
- Automatic hoisting of recursive `"$ref": "#"` and nested `#/$defs/*` into `components.schemas`
- OpenAPI `3.1.0` by default, auto-upgrading to `3.2.0` when active `QUERY` routes exist
- Coalesced lazy generation with weak `ETag`, `304 Not Modified`, and `HEAD` support
- Swagger UI, Scalar, `'none'`, or custom HTML renderer with CSP `nonce` and self-hosted `assetsBaseUrl` support

<details>
<summary><strong>Table of contents</strong></summary>

[The problem](#the-problem) . [When to use](#when-to-use) . [Installation](#installation) . [Quick start](#quick-start) . [Capabilities](#capabilities) . [Mental model](#mental-model) . [Common tasks](#common-tasks) . [API overview](#api-overview) . [Options](#options) . [Compatibility](#compatibility) . [Schema conversion](#schema-conversion) . [Troubleshooting](#troubleshooting) . [FAQ](#faq) . [Package relationships](#package-relationships) . [Architecture](#architecture) . [Resources](#resources)

</details>

---

## The problem

Most OpenAPI tooling makes you describe your data twice: once for runtime request validation, once for the docs (a hand-written JSON Schema, a stack of `@ApiProperty()` decorators, or a separately maintained YAML file). The two copies drift the moment someone updates one and forgets the other.

NextRush's router and compiler already collect a `CompiledRouteIR` for every registered route -- request/response schemas passed to `validate()` / `@Validate()`, summary/description/tags/security/media-types passed to `endpoint()` / `@Endpoint()`, and `authPolicy` metadata. `@nextrush/openapi` reads that existing metadata directly.

## When to use

**Use `@nextrush/openapi` if:**

- You use `@nextrush/validation`'s `validate()` / `@Validate()` and want an OpenAPI 3.1/3.2 document derived from those exact schemas
- You want `/openapi.json` plus Swagger UI or Scalar docs with zero duplicate schema declarations
- You use a Standard Schema library with native `jsonSchema` support, Zod v4, Valibot (`@valibot/to-json-schema`), ArkType, or a custom `toJsonSchema` converter

**Reach for something else if:**

- You want runtime request/response validation itself -- that is [`@nextrush/validation`](../validation)
- You are on Zod 3.x and need typed (non-`{}`) schemas without supplying your own `toJsonSchema` converter -- see [Schema conversion](#schema-conversion) below

---

## Installation

```bash
pnpm add @nextrush/openapi
# npm i @nextrush/openapi . yarn add @nextrush/openapi . bun add @nextrush/openapi
```

> [!NOTE]
> `@nextrush/openapi` is not re-exported by the `nextrush` meta package -- install and import it
> directly. `endpoint()` is re-exported from `nextrush` (`@nextrush/router`).

## Quick start

### Recommended: `mountOpenApi(app, options)`

```ts
import { createApp, createRouter, endpoint } from 'nextrush';
import { listen } from 'nextrush/serve';
import { validate } from '@nextrush/validation';
import { mountOpenApi } from '@nextrush/openapi';
import { z } from 'zod';

const User = z.object({ name: z.string().min(1), email: z.string() });

const app = createApp();
const router = createRouter();

router.post(
  '/users',
  validate(User),
  endpoint({ summary: 'Create a user', responses: { 201: User } }),
  (ctx) => {
    ctx.status = 201;
    ctx.json(ctx.body);
  }
);

app.route('/', router);
mountOpenApi(app, {
  info: { title: 'Users API', version: '1.0.0' },
  ui: 'scalar',
  defaultErrorResponses: true,
});

listen(app, 8080);
```

`mountOpenApi()` registers the spec and docs routes directly on `app` with `{ visibility: 'internal' }` (so the docs routes never appear in their own spec) and reads both baked and unbaked mounts.

### As middleware: `openapi({ app })` or `openapi({ router })`

```ts
import { openapi } from '@nextrush/openapi';

app.use(openapi({ app, info: { title: 'Users API', version: '1.0.0' } }));
// or, for a single router:
app.use(openapi({ router }));
```

### With `nextrush/class`

`@nextrush/class` projects the exact same route metadata automatically, including `operationId`, `security`, `requestMediaType`, `responseMediaType`, `responseHeaders`, and `statusCode`:

```ts
@Tags('Users')
@Controller('/users')
class UsersController {
  @Post('/')
  @HttpCode(201)
  @Validate({ body: User, headers: AuthHeaders })
  @Returns(201, User)
  create(@Body() body: typeof User._output) {
    return body;
  }
}
```

## Capabilities

**Document generation**
- Reads either `app` (via `app.compile()` and `INSPECT_PROVIDER`, covering both baked and unbaked mounts, including `:param<constraint>` prefixes on unbaked mounts) or `router.compileRoutes()`
- Emits OpenAPI `'3.1.0'` by default; auto-upgrades to `'3.2.0'` when any active `QUERY` route exists (or fails fast with `OpenApiConfigError` if `openapiVersion: '3.1.0'` is forced with active `QUERY` routes)
- Uses direction-aware schema conversion: `input` for `request.body`, `request.query`, `request.params`, and `request.headers`; `output` for `responses` and `responseHeaders`
- Caches `(schema, io)` separately so schemas whose input and output differ (`.default()`, `.transform()`, `z.coerce`) get distinct components, while identical shapes share a single `$ref`
- Hoists recursive `"$ref": "#"` self-references and nested `#/$defs/*` definitions into `components.schemas` with collision-safe names
- Decomposes flat and `allOf`-composed `query` and `headers` object schemas into individual parameters
- Filters forbidden OpenAPI header parameter names (`Accept`, `Content-Type`, `Authorization`, case-insensitive)
- Expands `router.all()` / `@All()` (`isAnyMethod: true`) across `get, post, put, delete, patch, head, options` (plus `query` under `3.2.0`), without emitting `requestBody` on `get`, `head`, or `options`
- Merges sibling constrained routes on the same OpenAPI path (e.g. `POST /users/:id<int>` and `POST /users/:id<uuid>`) without dropping `requestBody`, `responses`, or `security`
- Respects `authPolicy`: when global `security` is configured, `authPolicy: 'public'` routes emit `security: []`; when `defaultErrorResponses: true`, `authenticated` routes emit `401` and `authorized` routes emit `401` + `403` with `NextRushErrorEnvelope`
- Omits routes with `visibility: 'internal'` and routes matching segment-safe `exclude` prefixes (`/admin` excludes `/admin` and `/admin/*`, not `/admin-public`)

**Caching, HTTP, and concurrency**
- Generates lazily once per process on the first `GET`/`HEAD` request to the spec path
- Coalesces concurrent cold-start requests through a single in-flight promise (`pendingSpec`), and clears it on rejection so a subsequent request can retry
- Serves serialized JSON with a weak `ETag`, `Cache-Control: public, max-age=0, must-revalidate`, `304 Not Modified`, and `HEAD` support

**Docs UI and CSP**
- Supports `ui: 'swagger'` (default), `ui: 'scalar'`, `ui: 'none'`, or a custom `{ html: (specUrl, ctx) => string }` renderer
- Supports self-hosted `assetsBaseUrl` (disables external CDN links); default pinned CDN assets include SHA-384 Subresource Integrity (`integrity` + `crossorigin="anonymous"`)
- Reads CSP nonce from `getNonce(ctx)` or `ctx.state.cspNonce`, validates it before rendering, attaches `nonce` to both external and inline `<script>` tags, and auto-emits a default `Content-Security-Policy` header when none is already set (including the origin of a cross-origin `assetsBaseUrl`)

## Mental model

```text
GET/HEAD /openapi.json  --> cached? --> yes: send JSON + weak ETag (or 304 / HEAD)
                                   \--> no: coalesce via pendingSpec
                                            --> generateDocument(routes, options)
                                            --> cache { json, etag } --> send

GET/HEAD /docs          --> renderDocsHtml(specPath, title, { ui, assetsBaseUrl, nonce })
                        --> optional default CSP header when nonce is active
                        --> send HTML

any other path          --> middleware calls next() (never touched)
```

> [!TIP]
> For the internal module layout, sequence diagrams, and design trade-offs, see
> [`ARCHITECTURE.md`](./ARCHITECTURE.md).

---

## Common tasks

### Serve with Scalar and security schemes

```ts
mountOpenApi(app, {
  info: { title: 'My API', version: '2.1.0' },
  ui: 'scalar',
  servers: [{ url: 'https://api.example.com', description: 'Production' }],
  securitySchemes: {
    bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
  },
  security: [{ bearerAuth: [] }],
  defaultErrorResponses: true,
});
```

### Use self-hosted UI assets with a CSP nonce

```ts
mountOpenApi(app, {
  assetsBaseUrl: '/static/openapi',
  getNonce: (ctx) => ctx.state.cspNonce as string | undefined,
});
```

### Customize paths, exclusions, or disable docs UI

```ts
mountOpenApi(app, {
  path: '/spec.json',
  docs: false, // or '/reference'
  exclude: ['/internal', '/admin'],
});
```

### Gate exposure in production

```ts
mountOpenApi(app, {
  enabled: process.env.NODE_ENV !== 'production',
});
```

### Keep an internal route out of the spec

```ts
router.get(
  '/internal/metrics',
  endpoint({ visibility: 'internal' }),
  (ctx) => ctx.json(getMetrics())
);
```

### Supply a custom schema converter

```ts
mountOpenApi(app, {
  toJsonSchema: (schema) => myConverter(schema),
  onSchemaError: (err, { route, target }) => {
    console.warn('Schema conversion failed', { route, target, err });
  },
});
```

## API overview

The sealed public surface (ADR-0005).

| Export | Signature | Since | Stability | Description |
| ------ | --------- | ----- | --------- | ----------- |
| `openapi` | `(options: OpenApiOptions) => Middleware` | 1.0.0 | Stable | Middleware serving the spec and docs paths with lazy coalesced caching. |
| `mountOpenApi` | `(app: OpenApiMountableApp, options?: OpenApiMountOptions) => void` | 2.0.0 | Stable | Registers spec and docs routes directly on `app` with `visibility: 'internal'`. |
| `generateDocument` | `(routes: readonly CompiledRouteIR[], options?: OpenApiGeneratorOptions) => Promise<OpenApiDocument>` | 1.0.0 | Stable | Pure generator: transforms route IR directly with no router coupling or I/O. |
| `toOpenApiPath` | `(path: string) => string` | 1.0.0 | Stable | Converts a `:param` / `:param<constraint>` path pattern to OpenAPI `{param}` form. |
| `extractPathParams` | `(path: string) => string[]` | 1.0.0 | Stable | Extracts path parameter names from a `:param` pattern. |

**Exported types:** `OpenApiAppInspectionMount`, `OpenApiAppSource`, `OpenApiDocsUiPreset`, `OpenApiDocument`, `OpenApiGeneratorOptions`, `OpenApiInfo`, `OpenApiMiddlewareOptions`, `OpenApiMountOptions`, `OpenApiMountableApp`, `OpenApiOptions`, `OpenApiSecurityScheme`, `OpenApiServer`, `OpenApiTag`, `SchemaConverter`.

## Options

Defaults are read directly from `src/middleware.ts` and `src/types.ts`.

| Option | Type | Default | Description |
| ------ | ---- | ------- | ----------- |
| `router` | `Pick<Router, 'compileRoutes'>` | -- | Router to document (mutually exclusive with `app`). |
| `app` | `OpenApiAppSource` | -- | App to document, covering both baked and unbaked mounts (default in `mountOpenApi`). |
| `info` | `OpenApiInfo` | `{ title: 'API', version: '1.0.0' }` | Document `info` block (`title`, `version`, `summary`, `description`, `termsOfService`, `contact`, `license`). |
| `path` | `string` | `'/openapi.json'` | Exact-match path serving the JSON spec. |
| `docs` | `string \| false` | `'/docs'` | Exact-match path serving the docs UI, or `false` to disable. |
| `ui` | `OpenApiDocsUiPreset` | `'swagger'` | `'swagger'`, `'scalar'`, `'none'`, or `{ html: (specUrl, ctx?) => string }`. |
| `assetsBaseUrl` | `string` | `undefined` | Base URL for self-hosted Swagger/Scalar assets (disables CDN URLs). |
| `getNonce` | `(ctx: Context) => string \| undefined` | `ctx.state.cspNonce` | Resolves a base64/URL-safe CSP nonce for docs UI scripts. |
| `exclude` | `readonly string[]` | `undefined` | Segment-safe path prefixes to omit (e.g. `['/admin']` omits `/admin` and `/admin/*`, not `/admin-public`). |
| `enabled` | `boolean` | `true` | When `false`, serves nothing (middleware calls `next()`; `mountOpenApi()` is a no-op). |
| `openapiVersion` | `'3.1.0' \| '3.2.0'` | Auto (`'3.1.0'`, or `'3.2.0'` if any active `QUERY` route exists) | Pin the OpenAPI spec version. Forcing `'3.1.0'` with active `QUERY` routes throws `OpenApiConfigError`. |
| `servers` | `readonly OpenApiServer[]` | `undefined` | Top-level `servers` array. |
| `tags` | `readonly OpenApiTag[]` | `undefined` | Top-level `tags` descriptions. |
| `externalDocs` | `{ url: string; description?: string }` | `undefined` | Top-level `externalDocs` object. |
| `securitySchemes` | `Readonly<Record<string, OpenApiSecurityScheme>>` | `undefined` | Reusable `components.securitySchemes`. |
| `security` | `readonly Readonly<Record<string, readonly string[]>>[]` | `undefined` | Global security requirements (overridden to `[]` on `authPolicy: 'public'` routes). |
| `defaultErrorResponses` | `boolean` | `false` | Emit `NextRushErrorEnvelope` (`nextrush.error.v1`) and standard error responses (incl. `401`/`403` for protected routes). |
| `authPolicy` | `RouteAuthPolicy` | `'public'` | (`mountOpenApi` only) `authPolicy` metadata attached to the mounted spec/docs routes. |
| `toJsonSchema` | `SchemaConverter` | `defaultConvert` | Custom Standard Schema -> JSON Schema converter. |
| `onSchemaError` | `(err: unknown, context: { route: string; target: string }) => void` | `undefined` | Invoked when schema conversion throws instead of silently returning `{}`. |

## Compatibility

**Requirements:** NextRush 3.x . Node.js >=24 . TypeScript >=7.x . ESM-only.

**Runtimes:** Node.js >=24, Bun, Deno, and Edge runtimes -- zero `node:` imports.

**Optional dynamic converters:** `zod` (v4 `toJSONSchema`) and `@valibot/to-json-schema` are loaded lazily via dynamic `import()` only if installed in the consuming app.

---

## Schema conversion

When `toJsonSchema` is not supplied, `defaultConvert(schema, io)` runs in this order:

1. **Native Standard Schema `jsonSchema`** -- calls `schema['~standard'].jsonSchema[io]({ target: 'draft-2020-12' })`, falling back to the opposite direction if only one is present.
2. **ArkType** -- calls `schema.toJsonSchema()` directly on the schema object.
3. **Free-function dynamic imports** -- `zod` (`mod.toJSONSchema(schema, { io: 'input' })` for request targets, `mod.toJSONSchema(schema)` for responses) and `@valibot/to-json-schema` (`mod.toJsonSchema(schema)`).
4. **Fallback** -- returns `{}` without throwing when the vendor is unknown or the converter package is not installed.

All converted schemas pass through `stripNestedDollarSchema()`, which strips nested `$schema` keys and blocks prototype-pollution keys (`__proto__`, `constructor`, `prototype`).

> [!IMPORTANT]
> **Zod note:** typed JSON Schema output requires **Zod v4**'s `toJSONSchema`. Zod 3.x renders as `{}` unless you supply a custom `toJsonSchema` converter.

---

## Troubleshooting

<details>
<summary><strong>A schema renders as `{}` (empty object)</strong></summary>

Either the schema lacks native `jsonSchema` and is not a supported vendor (`zod` v4+, `valibot`, `arktype`), the converter package is not installed, or conversion threw. Supply `onSchemaError` to inspect thrown errors, install the converter package, or pass a custom `toJsonSchema`.

</details>

<details>
<summary><strong>A route does not appear in `/openapi.json`</strong></summary>

Check whether the route has `visibility: 'internal'` or matches an `exclude` prefix. Also make sure every route is registered before the first request to the spec path (the document is cached after first generation).

</details>

<details>
<summary><strong>`Invalid CSP nonce` error on `/docs`</strong></summary>

CSP nonces must contain only base64/URL-safe characters (`/^[A-Za-z0-9+/=_-]+$/`). Validation runs before HTML rendering.

</details>

## FAQ

**Does this validate requests or responses?**
No. It only reads schemas attached by `validate()` / `@Validate()` and `endpoint()` / `@Endpoint()`.

**Does it work with `nextrush/class`?**
Yes. `@Validate()`, `@Returns()`, `@HttpCode()`, `@Tags()`, `@Summary()`, `@Deprecated()`, `@Public()`, `@AuthPolicy()`, and `@Endpoint()` all project to the same `CompiledRouteIR` metadata.

**Why ESM-only?**
See the [Module Format Policy](https://github.com/0xTanzim/nextRush#module-format-policy).

---

## Package relationships

- **Depends on:** `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage-meta`, `@nextrush/types`.
- **Reads metadata from:** `@nextrush/router` (`compileRoutes()`) or a NextRush app (`compile()` + `INSPECT_PROVIDER`).
- **Often used with:** `@nextrush/validation` (`validate()` / `@Validate()`).

## Architecture

See **[`ARCHITECTURE.md`](./ARCHITECTURE.md)** for internal module structure, sequence diagrams, invariants, and design decisions.

## Resources

- Learn -- [Documentation](https://nextrush.dev/docs) . [Architecture](./ARCHITECTURE.md) . [RFCs](https://github.com/0xTanzim/nextRush/tree/main/docs/RFC)
- Changelog -- [CHANGELOG.md](./CHANGELOG.md)
- Report an issue -- [GitHub Issues](https://github.com/0xTanzim/nextRush/issues)
- Contribute -- [CONTRIBUTING.md](https://github.com/0xTanzim/nextRush/blob/main/CONTRIBUTING.md)

---

MIT (c) [Tanzim Hossain](https://github.com/0xTanzim)
