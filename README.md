<div align="center">

<img src="./apps/website/public/logo.svg" alt="NextRush logo" width="64" height="64" />

# NextRush

**Compiled-IR, multi-runtime TypeScript backend framework.**<br />
Write functional routes or zero-`reflect-metadata` Class/DI controllers on one portable core, verified at boot.

[![npm version](https://img.shields.io/npm/v/nextrush.svg)](https://www.npmjs.com/package/nextrush)
[![Runtimes](https://img.shields.io/badge/runtimes-Node%20%E2%89%A524%20%7C%20Bun%20%7C%20Deno%20%7C%20Edge-339933)](https://nextrush.dev/docs/reference/platforms)
[![TypeScript](https://img.shields.io/badge/TypeScript-7.x-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![ESM only](https://img.shields.io/badge/module-ESM--only-0f766e)](https://nextrush.dev/docs/architecture/versioning)
[![License: MIT](https://img.shields.io/badge/License-MIT-amber)](./LICENSE)

**[Docs](https://nextrush.dev/docs)** ·
**[Benchmarks](https://nextrush.dev/docs/benchmarks)** ·
**[Packages (51)](https://nextrush.dev/packages)** ·
**[Tenancy](https://nextrush.dev/docs/tenancy)** ·
**[Auth](https://nextrush.dev/docs/auth)** ·
**[IR Compiler](https://nextrush.dev/docs/architecture/ir-compiler)** ·
**[AI Skills](https://nextrush.dev/skills)**

</div>

---

## Why NextRush v5?

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme-highlights-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/readme-highlights-light.svg" />
  <img alt="NextRush v5 highlights: 99.4% raw Bun, #1 framework in Bun Stress, 1.33x faster than NestJS 12, and 127.1 MB lowest Node RSS" src="./docs/assets/readme-highlights-light.svg" width="100%" />
</picture>

<br />

| Pillar | What you get | Details |
| --- | --- | --- |
| **Compiled-IR** | 12 boot-time invariants catch bad wiring before traffic | [Architecture](#compiled-ir-architecture) |
| **Two pure tracks** | Functional (`nextrush`) or zero-`reflect-metadata` Class/DI (`nextrush/class`) | [Quick Start](#quick-start) |
| **6 native targets** | Bun, Node 24+, Deno, Edge, Lambda, and Next.js App Router | [Platforms](https://nextrush.dev/docs/reference/platforms) |
| **Built-in SaaS** | Tenancy, L1 auth/RBAC, typed config, OpenAPI 3.1/3.2, SSE, and cron | [Packages (51)](https://nextrush.dev/packages) |
| **Zero-dep & AX-first** | 0 third-party runtime deps, ESM-only, bundled `llms.txt` and `errors.json` | [Benchmarks](#benchmarks) |

### At a glance

| Capability | NextRush v5 | Hono | Fastify | Elysia | NestJS 12 |
| --- | :---: | :---: | :---: | :---: | :---: |
| Functional track | Yes | Yes | Yes | Yes | — |
| Class/DI track (zero `reflect-metadata`) | Yes | — | — | — | Uses `reflect-metadata` |
| Boot-time IR invariants (`IR-INV-01..12`) | Yes | — | — | — | — |
| Multi-runtime | 6 adapters | Web Standard | Node-first | Bun-first | Node-first |
| Pre-auth Tenancy + decoupled Auth core | Built-in | Plugins | Plugins | Plugins | DIY / ecosystem |
| Schema validation + OpenAPI | Standard Schema + 3.1/3.2 | Ecosystem | JSON Schema / type providers | TypeBox + OpenAPI | Standard Schema + Swagger |

> Hono (`@hono/cli`, `llms.txt`, `honojs/skills`), Elysia (`llms.txt`, `elysiajs/skills`), NestJS (`@nestjs/skills`), and Fastify (`fastify.dev/llms.txt`, plus community `TheCodePace/fastify-skills` / `mcollina/skills`) also ship AI/agent tooling in their ecosystems.

---

## Quick Start

### 1. Scaffold a project (recommended)

```bash
pnpm create nextrush my-api
cd my-api && pnpm dev
```

Choose functional, class-based, or full style, pick a middleware preset, and select your runtime target. See the [`create-nextrush` guide](./packages/create-nextrush/README.md).

### 2. Functional track

```bash
pnpm add nextrush @nextrush/body-parser
```

```typescript
import { createApp, createRouter } from 'nextrush';
import { listen } from 'nextrush/serve';
import { json } from '@nextrush/body-parser';

const app = createApp();
app.use(json());

const users = createRouter();
users.get('/', (ctx) => ctx.json([{ id: 1, name: 'Alice' }]));
users.get('/:id<int>', (ctx) => ctx.json({ id: Number(ctx.params.id) }));
users.post('/', (ctx) => {
  ctx.status = 201;
  ctx.json({ received: ctx.body });
});

app.route('/users', users);
await listen(app, 8080);
```

### 3. Class / DI track (zero `reflect-metadata`)

```bash
pnpm add nextrush @nextrush/class
```

```typescript
import { createApp } from 'nextrush';
import { listen } from 'nextrush/serve';
import { Controller, Get, Module, Param, Service, registerModule } from 'nextrush/class';

@Service()
class UserService {
  findById(id: string) {
    return { id, name: 'Alice' };
  }
}

@Controller('/users')
class UserController {
  static readonly inject = [UserService] as const;
  constructor(private readonly users: UserService) {}

  @Get('/:id')
  findOne(@Param('id') id: string) {
    return this.users.findById(id);
  }
}

@Module({
  controllers: [UserController],
  providers: [UserService],
  exports: [UserService], // Enforced at boot (DI_MODULE_VISIBILITY)
})
class UserModule {}

@Module({ imports: [UserModule] })
class AppModule {}

const app = createApp();
registerModule(app, AppModule, { prefix: '/api' });
await listen(app, 8080);
```

### 4. Portable Web-Standard Fetch (Workers, Deno, Edge)

```typescript
import { createApp } from 'nextrush';
import { toFetchHandler } from 'nextrush/fetch';

const app = createApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));

export default { fetch: toFetchHandler(app) };
```

---

## Compiled-IR Architecture

NextRush separates boot-time planning from hot-path dispatch. Every registered route, middleware stage, guard, and extension lowers into a single immutable `CompiledAppIR`, verified across three checkpoints (`pre-pass`, `post-transform`, and `final`) before the server accepts traffic.

```mermaid
flowchart LR
  A["Application<br/>routes, middleware, modules"] --> B["plan-builder.ts<br/>CompiledAppIR"]
  B --> C{"verifyCompiledAppFast()<br/>IR-INV-01..12"}
  C -->|fail| E["NR_IR_INVARIANT_VIOLATION<br/>fail fast at boot"]
  C -->|pass| D["compile-app.ts<br/>observers & telemetry"]
  D --> F["CompiledApp<br/>unrolled fastpaths"]
```

Why this matters in production:

- **Security invariants cannot be bypassed silently** — placing `ENFORCES_AUTHZ` before `ENFORCES_AUTHN`, moving `READS_BODY` ahead of a security gate, or stripping stage effects aborts boot with `NR_IR_INVARIANT_VIOLATION`.
- **Lean routes stay zero-overhead** — routes without onion wrappers execute on unrolled `route-first-lean` fastpaths in `@nextrush/stage`, and Class/DI controllers pre-compile their dependency resolution plans in `@nextrush/di`.
- **Deterministic agent introspection** — `inspectCompiledIR()` from `nextrush/ax` exposes the exact compiled stage graph for tooling, audits, and CI checks.

Read the full spec: [IR compiler and invariants](https://nextrush.dev/docs/architecture/ir-compiler) · [Package hierarchy](https://nextrush.dev/docs/architecture/package-hierarchy).

---

## Performance

Run `pnpm --filter nextrush-benchmark describe` for the active harness contract.

<!-- SYNC:BENCHMARK:START -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme-benchmarks-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/readme-benchmarks-light.svg" />
  <img alt="NextRush v5 two-machine benchmark summary across Bun and Node.js Release and Stress suites" src="./docs/assets/readme-benchmarks-light.svg" width="100%" />
</picture>

<br />

### NextRush v5 Two-Machine Suite (`oha 1.17.0` · AWS `c8i.2xlarge`)

Client and server run on separate 8-vCPU instances (pipelining `1`, parity-validated before timing). Scores are geometric mean throughput ratios vs the bare runtime baseline (`1.000`).

| Suite | Profile & Connections | Run Scope | NextRush & Competitors (Geomean Ratio) |
| --- | --- | --- | --- |
| **Bun Functional** | `release` `8×30s` · `64c, 256c` | Functional vs Elysia/Hono | Elysia `1.006` · Raw `1.000` · **NextRush Fn `0.994`** _(0.992-0.995)_ · Hono `0.879` |
| **Bun Class / DI** | `release` `8×30s` · `64c, 256c` | Fn + Class/DI vs Hono | Raw `1.000` · **NextRush Fn `0.995`** · **Class/DI `0.975`** _(0.974-0.977)_ · Hono `0.880` |
| **Bun Stress** | `stress` `3×20s` · `256c, 512c, 1024c` | All 5 targets | Raw `1.000` · **NextRush Fn `0.938`** _(#1 fw, 8 wins)_ · **Class/DI `0.860`** · Elysia `0.819` · Hono `0.728` |
| **Node Functional** | `release` `8×30s` · `64c, 256c` | Functional vs Fastify/Hono | Raw `1.000` · Fastify `0.955` · **NextRush Fn `0.918`** _(0.915-0.922)_ · Hono `0.707` |
| **Node Class / DI** | `release` `8×30s` · `64c, 256c` | Fn + Class/DI vs NestJS 12 | Raw `1.000` · **NextRush Fn `0.917`** · **Class/DI `0.901`** _(0.898-0.904)_ · NestJS 12 `0.679` (**1.33×** faster) |
| **Node Stress** | `stress` `3×20s` · `256c, 512c, 1024c` | All 5 targets | Raw `1.000` · Fastify `0.933` · **NextRush Fn `0.896`** · **Class/DI `0.880`** · Hono `0.735` |

### Independent Community Suites (Single-Machine `c8i.2xlarge`)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/readme-community-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/readme-community-light.svg" />
  <img alt="Independent community benchmark highlights for fastify/benchmarks and SaltyAom suites" src="./docs/assets/readme-community-light.svg" width="100%" />
</picture>

<br />

| Upstream Suite | Tool & Topology | Workload | Result |
| --- | --- | --- | --- |
| **`fastify/benchmarks`** ([repo](https://github.com/fastify/benchmarks) · [results](https://nextrush.dev/docs/benchmarks/fastify-suite)) | `autocannon -c 100 -p 10 -d 40` · Node | `GET /` (25 targets) | **#1 full `nextrush-class` (184,496 req/s, p99 11ms)** · **#2 full `nextrush` (183,946 req/s)** · `fastify` (181,037 req/s) |
| **`fastify/benchmarks`** ([repo](https://github.com/fastify/benchmarks) · [results](https://nextrush.dev/docs/benchmarks/fastify-suite)) | `autocannon -c 100 -p 10 -d 40` · Node | `POST /` Echo (10 targets) | **#2 overall `nextrush-class` (102,771 req/s, p99 18ms)** · `fastify` (102,565 req/s) |
| **`SaltyAom Mode 1`** ([repo](https://github.com/SaltyAom/bun-http-framework-benchmark) · [results](https://nextrush.dev/docs/benchmarks/saltyaom-suite)) | `bombardier v1.2.6` · 32/32 verified | Node (15 targets) | **`nextrush` 17,376** geomean (**lowest RSS of 15 Node: 127.1 MB**) · **`nextrush-class` 17,339** (**2.34×** vs `nest` 7,395) |
| **`SaltyAom Mode 1`** ([repo](https://github.com/SaltyAom/bun-http-framework-benchmark) · [results](https://nextrush.dev/docs/benchmarks/saltyaom-suite)) | `bombardier v1.2.6` · 32/32 verified | Bun (11 targets) | **`nextrush` 42,763** geomean (Ping 175,509), ahead of `hono` (41,972) |

> Single-machine loopback RPS is never mixed with two-machine `oha` ratios above.
> Explore every workload interactively at **[nextrush.dev/docs/benchmarks](https://nextrush.dev/docs/benchmarks)** · [archive manifest](./apps/benchmark/archives/v5-2026-12-31/MANIFEST.md) · [harness source](./apps/benchmark).
<!-- SYNC:BENCHMARK:END -->

Explore the full breakdown:
[Two-Machine Suite](https://nextrush.dev/docs/benchmarks) ·
[Fastify Community Suite](https://nextrush.dev/docs/benchmarks/fastify-suite) ·
[SaltyAom Community Suite](https://nextrush.dev/docs/benchmarks/saltyaom-suite) ·
[Methodology & SHA-256 Archive](https://nextrush.dev/docs/benchmarks/methodology)

---

## Production SaaS Capabilities

### Multi-tenant resolution + L1 Auth

Resolve tenants before authentication with strict JSON freezing and synchronous L1 cache hits ([Tenancy docs](https://nextrush.dev/docs/tenancy)), then verify tokens/cookies and replace stale claims with live membership ([Auth docs](https://nextrush.dev/docs/auth)).

```typescript
import { createApp, errorHandler } from 'nextrush';
import { defineTenancy, okTenant, subdomain, tenantNotFound } from '@nextrush/tenancy';
import { createAuth, requirePermission, type AuthProvider } from '@nextrush/auth';

// Replace with your real repository and identity provider (Better Auth, JWKS/OIDC, etc.)
declare const db: { findTenant(slug: string, opts: { signal?: AbortSignal }): Promise<{ id: string; plan: string } | null> };
declare const sessionProvider: AuthProvider<'admin' | 'member', 'reports:write'>;

const tenancy = defineTenancy()
  .from(subdomain({ rootDomain: 'example.com' }))
  .resolve(async ({ value, signal }) => {
    const row = await db.findTenant(value, { signal });
    return row ? okTenant(row.id, { plan: row.plan }) : tenantNotFound();
  })
  .cache({ ttlMs: 30_000 })
  .build();

const auth = createAuth({ provider: sessionProvider, defaults: { crossTenantDenialMode: '404' } });

const app = createApp();
app.use(errorHandler());
app.use(tenancy.middleware());

app.patch('/reports/:id', auth.protect(requirePermission('reports:write')), (ctx) => {
  const tenant = tenancy.require(ctx);
  ctx.json({ tenantId: tenant.tenantId, updated: ctx.params.id });
});
```

### Standard Schema validation + Zero-config OpenAPI 3.1/3.2

Describe schemas once with Zod, Valibot, or ArkType — serve runtime validation and live `/openapi.json` + docs UI from the same route metadata ([Validation](https://nextrush.dev/docs/reference/validation) · [OpenAPI](https://nextrush.dev/docs/reference/openapi)).

```typescript
import { createApp, endpoint } from 'nextrush';
import { json } from '@nextrush/body-parser';
import { validate } from '@nextrush/validation';
import { mountOpenApi } from '@nextrush/openapi';
import { z } from 'zod';

const CreateUser = z.object({ name: z.string().min(1), email: z.string().email() });
const app = createApp();
app.use(json());

app.post('/users', validate(CreateUser), endpoint({ summary: 'Create user', responses: { 201: CreateUser } }), (ctx) => {
  ctx.status = 201;
  ctx.json(ctx.body);
});

mountOpenApi(app, { info: { title: 'My API', version: '1.0.0' } });
```

### AI / Realtime streaming (SSE & NDJSON)

Stream tokens, events, and logs across runtimes with backpressure and abort handling ([Streaming docs](https://nextrush.dev/docs/reference/stream)).

```typescript
import { createApp } from 'nextrush';
import { sse } from '@nextrush/stream';

const app = createApp();

app.get('/events', (ctx) =>
  sse(ctx, async (writer) => {
    await writer.write({ event: 'token', data: { text: 'Hello from NextRush' } });
  }),
);
```

### Zero-port & DI-isolated testing

Test real dispatch pipelines in milliseconds with Web `Request`/`Response` or override DI bindings per test ([Testing docs](https://nextrush.dev/docs/reference/testing)).

```typescript
import { createTestModule } from '@nextrush/testing';

const moduleRef = await createTestModule({
  controllers: [UserController],
  providers: [UserService],
})
  .override(UserService)
  .useValue({ findById: (id: string) => ({ id, name: 'Mock' }) })
  .compile();
```

---

## Deploy Everywhere

| Runtime | Package / Entry | Docs |
| --- | --- | --- |
| **Node.js `>=24`** | `listen` / `serve` from `nextrush/serve` (`@nextrush/adapter-node`) | [Node guide](https://nextrush.dev/docs/reference/platforms/node) |
| **Bun** | `@nextrush/adapter-bun` (or `nextrush/fetch`) | [Bun guide](https://nextrush.dev/docs/reference/platforms/bun) |
| **Deno** | `@nextrush/adapter-deno` (or `nextrush/fetch`) | [Deno guide](https://nextrush.dev/docs/reference/platforms/deno) |
| **Cloudflare Workers / Vercel & Netlify Edge** | `@nextrush/adapter-edge` or `nextrush/fetch` | [Edge guide](https://nextrush.dev/docs/reference/platforms/edge) |
| **AWS Lambda / GCF / Azure Functions** | `@nextrush/adapter-serverless` | [Serverless guide](https://nextrush.dev/docs/reference/platforms/serverless) |
| **Next.js App Router (`route.ts`)** | `nextrush/nextjs` (`@nextrush/adapter-nextjs`) | [Next.js guide](https://nextrush.dev/docs/reference/platforms/nextjs) |

---

## Modular Ecosystem (51 Public Packages)

Install only what you use. Below are the primary developer-facing packages — **[browse all 51 packages](https://nextrush.dev/packages)** or view the **[A–Z package reference](https://nextrush.dev/docs/reference/packages)**.

| Category | Key Packages | Reference |
| --- | --- | --- |
| **Core & Tracks** | `nextrush`, `@nextrush/core`, `@nextrush/router`, `@nextrush/errors`, `@nextrush/class`, `@nextrush/di`, `@nextrush/cls` | [Core](https://nextrush.dev/docs/reference/core) · [Router](https://nextrush.dev/docs/reference/router) · [Class/DI](https://nextrush.dev/docs/reference/class) |
| **Identity & Tenancy** | `@nextrush/auth` (Better Auth, JWKS/OIDC, Webhooks), `@nextrush/tenancy` (subdomain, domain, header, CLS pools) | [Auth](https://nextrush.dev/docs/auth) · [Tenancy](https://nextrush.dev/docs/tenancy) |
| **Security & Validation** | `@nextrush/security`, `@nextrush/helmet`, `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/rate-limit`, `@nextrush/validation`, `@nextrush/openapi` | [Security](https://nextrush.dev/docs/reference/security) · [Validation](https://nextrush.dev/docs/reference/validation) · [OpenAPI](https://nextrush.dev/docs/reference/openapi) |
| **Parsing & Responses** | `@nextrush/body-parser`, `@nextrush/form-data`, `@nextrush/cookies`, `@nextrush/compression`, `@nextrush/static`, `@nextrush/template` | [Reference index](https://nextrush.dev/docs/reference) |
| **Realtime, Streaming & Jobs** | `@nextrush/stream` (SSE/NDJSON), `@nextrush/websocket`, `@nextrush/events`, `@nextrush/schedule` (DST-aware cron) | [Stream](https://nextrush.dev/docs/reference/stream) · [WebSocket](https://nextrush.dev/docs/reference/websocket) · [Schedule](https://nextrush.dev/docs/reference/schedule) |
| **Config & Observability** | `@nextrush/config`, `@nextrush/observe`, `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`, `@nextrush/logger`, `@nextrush/health`, `@nextrush/request-id` | [Config](https://nextrush.dev/docs/reference/config) · [Observe](https://nextrush.dev/docs/reference/observe) · [OTEL](https://nextrush.dev/docs/reference/otel) |
| **AX, CLI & Testing** | `@nextrush/ax`, `@nextrush/dev`, `@nextrush/testing`, `@nextrush/express-bridge`, `create-nextrush` | [AX](https://nextrush.dev/docs/reference/ax) · [Dev CLI](https://nextrush.dev/docs/reference/dev) · [Testing](https://nextrush.dev/docs/reference/testing) |

<details>
<summary><strong>Module format & zero-dependency policy</strong></summary>

<br>

- **ESM-only, permanently** — No `@nextrush/*` package publishes a `require` condition (`pnpm validate:esm-only` enforces this in CI). Node `>=24` supports native `require(esm)` for CommonJS callers needing synchronous graphs. See [Module Format & Compatibility](https://nextrush.dev/docs/architecture/versioning).
- **Zero-dependency cores** — Both `nextrush` (functional) and `nextrush/class` (Class/DI) have zero third-party runtime dependencies. Optional peers (`@nextrush/class`, `@nextrush/di`, `@nextrush/cls`, `@nextrush/ax`, `@nextrush/auth`, `@nextrush/tenancy`, `@nextrush/config`, `@nextrush/adapter-nextjs`) stay off disk until installed.

</details>

---

## Built for AI Agents & LLMs (AX-First)

Every public contract exposes flat types, structured `NextRushError` codes with actionable fixes, and machine-readable manifests.

| Surface | URL / Import | Purpose |
| --- | --- | --- |
| **Agent Skills** | [`nextrush.dev/skills`](https://nextrush.dev/skills) · [`/skills.json`](https://nextrush.dev/skills.json) | Installable skills for functional, class/DI, auth, and tenancy workflows |
| **LLM Context** | [`/llms.txt`](https://nextrush.dev/llms.txt) · [`/llms-full.txt`](https://nextrush.dev/llms-full.txt) | Concise and full documentation bundles for coding agents |
| **Track-Scoped LLM Context** | [`/llms-functional.txt`](https://nextrush.dev/llms-functional.txt) · [`/llms-class.txt`](https://nextrush.dev/llms-class.txt) | Zero cross-track contamination for functional or class/DI prompts |
| **Machine Spec & Errors** | [`/agent-spec.json`](https://nextrush.dev/agent-spec.json) · [Error Explorer](https://nextrush.dev/docs/errors) | Structured API surface and every canonical `NextRushError` code |
| **Runtime Introspection** | `import { doctor, inspectCompiledIR, trace } from 'nextrush/ax'` | App model, security matrix, IR diagnostics, and request tracing ([AX docs](https://nextrush.dev/docs/reference/ax)) |

Every published `nextrush` tarball also bundles `agent-manifest.json`, `errors.json`, `llms.txt`, and `AGENTS.md` directly inside `node_modules/nextrush/`.

---

## Roadmap

| Milestone | Status | Highlights |
| --- | --- | --- |
| **v5.0.0** | **Released (Stable)** | `CompiledAppIR` + 12 boot invariants (`IR-INV-01..12`), unrolled `route-first-lean` fastpaths, zero-`reflect-metadata` Class/DI with enforced module visibility (`DI_MODULE_VISIBILITY`), `@nextrush/tenancy`, `@nextrush/auth`, `@nextrush/config`, `@nextrush/schedule`, `@nextrush/observe`, `nextrush/ax`, and two-machine benchmark suites across 6 runtimes. [Release notes](https://github.com/0xTanzim/nextRush/releases/tag/v5.0.0) |
| **v5.0.x** | Planned | Uniform `nextrush.error.v1` envelope across router `404`, validation, body-parser, and `500` responses ([#177](https://github.com/0xTanzim/nextRush/issues/177)). Fixed: `cloudflare: true` hop-count validation precedence ([#110](https://github.com/0xTanzim/nextRush/issues/110)). |
| **v5.x** | Roadmap | [`@nextrush/resilience`](https://github.com/0xTanzim/nextRush/issues/180) (retry, circuit-breaker, timeout, bulkhead for outbound calls) and a [gRPC wrapper package](https://github.com/0xTanzim/nextRush/issues/53). |
| **v6** | Exploring | Deeper AOT IR optimization passes (specialized route lowering and static serialization hooks), extended multi-tenant workflow primitives, and richer automated AX verification. |

Full roadmap: [docs/architecture/roadmap](https://nextrush.dev/docs/architecture/roadmap) · Open issues: [GitHub Issues](https://github.com/0xTanzim/nextRush/issues).

---

## Documentation Map

> Note: New v5 docs pages (`/docs/benchmarks`, `/docs/tenancy`, `/docs/reference/config`, `/docs/reference/schedule`) are generated from this branch and go live with the v5 website deploy.

| Area | Links |
| --- | --- |
| **Getting Started** | [Quick Start](https://nextrush.dev/docs/getting-started/quick-start) · [CLI](https://nextrush.dev/docs/getting-started/cli) · [All Docs](https://nextrush.dev/docs) |
| **Architecture** | [IR Compiler & Invariants](https://nextrush.dev/docs/architecture/ir-compiler) · [Package Hierarchy](https://nextrush.dev/docs/architecture/package-hierarchy) · [Adapters](https://nextrush.dev/docs/architecture/adapters) · [Versioning & ESM](https://nextrush.dev/docs/architecture/versioning) |
| **Core Features** | [Tenant Resolution](https://nextrush.dev/docs/tenancy) · [Authentication](https://nextrush.dev/docs/auth) · [Modules & DI](https://nextrush.dev/docs/reference/class/modules) · [Errors](https://nextrush.dev/docs/errors) |
| **Performance** | [Benchmarks Explorer](https://nextrush.dev/docs/benchmarks) · [Methodology](https://nextrush.dev/docs/benchmarks/methodology) · [Performance Tuning](https://nextrush.dev/docs/production/performance-tuning) |
| **Production Ops** | [Security Guide](https://nextrush.dev/docs/production/security) · [Packages Directory](https://nextrush.dev/packages) · [AI Skills](https://nextrush.dev/skills) |

---

## CLI & Development

```bash
# Project CLI (install @nextrush/dev as a devDependency)
nextrush dev                      # Hot reload dev server
nextrush build                    # Production build
nextrush generate controller user # Scaffolds controller, service, middleware, guard, or route

# Monorepo contributors
pnpm install
pnpm build
pnpm test
pnpm typecheck
```

## Contributing & License

Contributions are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) for workspace layout, commit conventions, and release workflow, and [CHANGELOG.md](./CHANGELOG.md) for release history.

MIT © [Tanzim Hossain](https://github.com/0xTanzim)
