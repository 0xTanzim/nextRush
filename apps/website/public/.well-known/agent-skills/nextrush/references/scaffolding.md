# Scaffolding & Dev CLI

## Create a new app (Bun-first)

```bash
bun create nextrush my-api
bunx create-nextrush@latest my-api
npm create nextrush@latest my-api
npx create-nextrush@latest my-api

# Non-interactive
bun create nextrush my-api --yes --no-git --no-install
```

> **pnpm 11.x / Deno `@latest` note** ([pnpm#8659](https://github.com/pnpm/pnpm/issues/8659)):
> `pnpm create nextrush` and `deno run -A npm:create-nextrush@latest` can resolve an older release when there is a version gap. Use `bun create nextrush` or `npm create nextrush` so `@latest` resolves accurately.

Interactive prompts let you pick:

- Style: **functional** | **class-based** | **full**
- Runtime target: **bun** | **node** | **deno**
- Middleware preset
- Package manager

Class and full templates install `nextrush/class` and the DI packages automatically.

## `@nextrush/dev` CLI

```bash
bun add -d @nextrush/dev

bunx nextrush dev                   # development server (multi-runtime aware)
bunx nextrush build                 # production build (SWC, multi-runtime)
bunx nextrush generate controller user
bunx nextrush g c user              # alias
bunx nextrush g s user-profile      # service
bunx nextrush g mw logger           # functional middleware
bunx nextrush g guard auth          # class guard
bunx nextrush g r products          # functional route module
bunx nextrush g m billing           # class feature module
bunx nextrush codemod               # automated migrations
```

For inspecting routes, catching common wiring bugs, and tracing requests locally, see `ax-cli.md`.

| Generator | Alias | Output |
|---|---|---|
| controller | c | `src/controllers/<name>.controller.ts` |
| service | s | `src/services/<name>.service.ts` |
| middleware | mw | `src/middleware/<name>.ts` |
| guard | g | `src/guards/<name>.guard.ts` |
| route | r | `src/routes/<name>.ts` |
| module | m | `src/modules/<name>.module.ts` |

## Typical `package.json` scripts

```json
{
  "scripts": {
    "dev": "nextrush dev",
    "build": "nextrush build",
    "start": "bun dist/index.js"
  }
}
```

For Node `>= 24`, replace `"start"` with `"node dist/index.js"`.

## Why use `nextrush build`?

`nextrush/class` uses explicit `static readonly inject = [...] as const` with zero `reflect-metadata`, and `nextrush build` runs SWC with decorator and multi-runtime preflight checks (for example, catching `emitDecoratorMetadata: true` without `experimentalDecorators: true`).

## Programmatic usage

```typescript
import { generate, dev, build } from '@nextrush/dev';

await generate('controller', 'user', process.cwd());
```
