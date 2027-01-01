# nextrush

> The meta package for NextRush v5 - Compiled-IR, multi-runtime TypeScript backend framework. Re-exports `createApp`, `createRouter`, `endpoint`, `acceptQuery`, `createGuard`, `forwardStageMeta`, HTTP errors, and shared types on the root entry, with dedicated subpaths for Node (`nextrush/serve`, `nextrush/node`), portable Fetch (`nextrush/fetch`), Class/DI (`nextrush/class`), CLS (`nextrush/cls`), Next.js (`nextrush/nextjs`), Auth (`nextrush/auth`), Tenancy (`nextrush/tenancy`), Config (`nextrush/config`), and AX (`nextrush/ax`).

[![npm version](https://img.shields.io/npm/v/nextrush.svg)](https://www.npmjs.com/package/nextrush)
[![downloads](https://img.shields.io/npm/dm/nextrush.svg)](https://www.npmjs.com/package/nextrush)
[![bundle size](https://img.shields.io/bundlephobia/minzip/nextrush.svg)](https://bundlephobia.com/package/nextrush)
[![types](https://img.shields.io/npm/types/nextrush.svg)](https://www.npmjs.com/package/nextrush)
[![ESM only](https://img.shields.io/badge/module-ESM--only-blue.svg)](https://nodejs.org/api/esm.html)
[![license](https://img.shields.io/npm/l/nextrush.svg)](https://github.com/0xTanzim/nextRush/blob/main/LICENSE)

| | |
| --- | --- |
| **Purpose** | Single entry point for building a NextRush v5 app with a router pre-wired on `createApp()` |
| **Package type** | Core (meta package) |
| **Version / Status** | `5.0.0-beta.3` (Beta) |
| **Support tier** | Public - core (semver-guarded) |
| **Maintenance** | Active |
| **Runtime** | Node.js `>=24` via `nextrush/serve`; Bun, Deno, Edge, Lambda, and Next.js via `nextrush/fetch` or dedicated `@nextrush/adapter-*` packages |
| **Module format** | ESM-only (`type: "module"`, zero `require` condition) |
| **TypeScript** | Strict TypeScript `>=7.x`, zero `any` in public types |

## Highlights

- **Zero third-party runtime dependencies** on both the functional root entry and `nextrush/class`
- **6 internal workspace dependencies** on every install: `@nextrush/adapter-node`, `@nextrush/core`, `@nextrush/errors`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/types`
- **8 optional peer dependencies** stay off disk until installed: `@nextrush/adapter-nextjs`, `@nextrush/auth`, `@nextrush/ax`, `@nextrush/class`, `@nextrush/cls`, `@nextrush/config`, `@nextrush/di`, `@nextrush/tenancy`
- **Compiled-IR boot checks**: `compileApp()` and `verifyCompiledAppFast()` enforce `IR-INV-01` through `IR-INV-12` at boot
- **AX-ready tarball**: ships `agent-manifest.json`, `errors.json`, `llms.txt`, and `AGENTS.md` inside `node_modules/nextrush/`

## Installation

```bash
pnpm add nextrush
# npm i nextrush | yarn add nextrush | bun add nextrush
```

Optional dev toolkit (`nextrush dev`, `nextrush build`, `nextrush generate`):

```bash
pnpm add -D @nextrush/dev
```

## Subpath exports

| Import path | Purpose | Requires optional peer? |
| --- | --- | --- |
| `nextrush` | `createApp`, `Application`, `createRouter`, `Router`, `compose`, `createGuard`, `forwardStageMeta`, `acceptQuery`, `endpoint`, HTTP errors, `ContentType`, `HttpStatus`, core types | No |
| `nextrush/serve` | Node.js `listen`, `serve`, `createHandler`, `ServeOptions`, `ServerInstance` | No |
| `nextrush/node` | Same Node.js server exports as `nextrush/serve` | No |
| `nextrush/fetch` | Portable Web-Standard `toFetchHandler` (Bun, Deno, Cloudflare Workers, Vercel/Netlify Edge) | No |
| `nextrush/class` | `@Module`, `@Controller`, `@Service`, `@Get`/`@Post`/..., guards, filters, interceptors, `registerModule`, zero-`reflect-metadata` DI | `@nextrush/class` + `@nextrush/di` |
| `nextrush/cls` | Ambient AsyncLocalStorage request context | `@nextrush/cls` |
| `nextrush/nextjs` | Next.js App Router (`route.ts`) mount helper | `@nextrush/adapter-nextjs` |
| `nextrush/auth` | Decoupled L1 auth, authority resolution, RBAC/ABAC | `@nextrush/auth` |
| `nextrush/tenancy` | Pre-auth tenant resolution, strict JSON freezing, scope narrowing | `@nextrush/tenancy` |
| `nextrush/config` | Layered, secret-safe, multi-runtime config | `@nextrush/config` |
| `nextrush/ax` | `doctor`, `inspectCompiledIR`, `trace`, `batch`, `benchmark` | `@nextrush/ax` |

Note: `listen`, `serve`, `createHandler`, and `toFetchHandler` are NOT exported from the root `nextrush` entry. Import them from `nextrush/serve` (or `nextrush/node`) and `nextrush/fetch`.

## Quick start

### Node.js (functional)

```bash
pnpm add nextrush @nextrush/body-parser
```

```ts
import { createApp, createRouter } from 'nextrush';
import { listen } from 'nextrush/serve';
import { json } from '@nextrush/body-parser';

const app = createApp();
app.use(json());

const users = createRouter();
users.get('/:id<int>', (ctx) => ctx.json({ id: Number(ctx.params.id) }));
users.post('/', (ctx) => {
  ctx.status = 201;
  ctx.json({ received: ctx.body });
});

app.route('/users', users);
await listen(app, 8080);
```

### Bun, Deno, or Edge (portable Fetch)

```ts
import { createApp } from 'nextrush';
import { toFetchHandler } from 'nextrush/fetch';

const app = createApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));

export default { fetch: toFetchHandler(app) };
```

### Class / DI (zero `reflect-metadata`)

```bash
pnpm add nextrush @nextrush/class
```

```ts
import { createApp } from 'nextrush';
import { listen } from 'nextrush/serve';
import { Controller, Get, Module, Service, registerModule } from 'nextrush/class';

@Service()
class GreetingService {
  hello() {
    return { message: 'Hello from NextRush' };
  }
}

@Controller('/hello')
class GreetingController {
  static readonly inject = [GreetingService] as const;
  constructor(private readonly service: GreetingService) {}

  @Get()
  index() {
    return this.service.hello();
  }
}

@Module({ controllers: [GreetingController], providers: [GreetingService] })
class AppModule {}

const app = createApp();
registerModule(app, AppModule);
await listen(app, 8080);
```

## When to install `@nextrush/core` directly

Use `nextrush` for applications. Reach for `@nextrush/core` directly only when building a custom meta-package or adapter where you do not want a pre-wired router or `@nextrush/adapter-node`.

## Resources

- **Documentation** - https://nextrush.dev/docs
- **Benchmarks** - https://nextrush.dev/docs/benchmarks
- **IR Compiler** - https://nextrush.dev/docs/architecture/ir-compiler
- **All 51 Packages** - https://nextrush.dev/packages | https://nextrush.dev/docs/reference/packages
- **AI Skills & LLM Bundles** - https://nextrush.dev/skills | https://nextrush.dev/llms.txt
- **Module Format Policy** - https://nextrush.dev/docs/architecture/versioning
- **Repository & Issues** - https://github.com/0xTanzim/nextRush

---

MIT (c) Tanzim Hossain
