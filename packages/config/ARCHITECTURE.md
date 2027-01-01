# `@nextrush/config` Architecture

## 1. Purpose and Layer Placement

`@nextrush/config` is an independent **Layer 3 (`ADR-0050`)** capability package providing vendor-agnostic, fail-fast, secret-safe configuration across Node, Bun, Deno, Cloudflare Workers, and Vercel Edge.

```mermaid
flowchart LR
    subgraph Sources["ConfigSource Pipeline (ordered, last wins)"]
        F["@nextrush/config/files\n(envFiles, jsonFile — node:fs isolated)"]
        E["Runtime Env / Binding\n(process.env, Deno.env, Workers env)"]
        R["Remote Secret Source\n(ctx.current, AbortSignal, secret:true)"]
    end

    subgraph Core["@nextrush/config (0 node:*)"]
        M["Null-Proto Merge +\nPrefix Strip + Empty Normalization"]
        V["3-Mode Validator\n(env.* | @nextrush/schema | Custom Fn)"]
        H["Cycle-Safe Freeze +\nSecret Redaction + AX Manifest"]
        M --> V --> H
    end

    F --> M
    E --> M
    R --> M
    H --> APP["Functional App\n(frozen property reads)"]
    H --> DI["@nextrush/config/class\n(DI_TOKEN / ConfigModule)"]
    H --> AX["describeConfig()\n(nextrush.config.v1)"]
```

## 2. Subpath Boundaries

| Subpath | Runtime Scope | Responsibilities |
|---|---|---|
| `@nextrush/config` | Portable (0 `node:*`) | `defineConfig`, `loadConfig`, `defineConfig.fromBinding`, `env.*`, `parseEnvText`, coercers, redaction, `describeConfig`, `ConfigError` hierarchy |
| `@nextrush/config/files` | Node / Bun / Deno | `envFiles`, `dotenvFile`, `jsonFile`, `NODE_ENV=test` `.env.local` skip, bounded `node:fs` reads |
| `@nextrush/config/class` | Portable | `createConfigToken`, `provideConfig`, `ConfigModule.forRoot` / `forRootAsync` (zero runtime dependency on `@nextrush/di` or `@nextrush/class`; config objects carry `DI_TOKEN` directly) |
| `@nextrush/config/testing` | Portable | `createTestConfig` (zero-FS deterministic overrides) |

## 3. Security & Correctness Invariants

1. **Zero `process.env` mutation:** Runtime environment values are copied into a null-prototype record and never written back.
2. **Defense-in-depth secret redaction:** Explicit `secrets`, `env.secret()`, `source.secret: true`, key-pattern heuristics, and URL credential scrubbing protect `JSON.stringify`, `util.inspect`, `describeConfig`, and error messages.
3. **Fail-closed remote sources:** Every async source runs under a bounded `AbortSignal` timeout; failures throw `ConfigSourceError` unless `optional: true`.
4. **Linear `O(n)` `.env` parsing:** No backtracking regexes, no default `$VAR` expansion, prototype-pollution keys (`__proto__`, `constructor`, `prototype`) stripped.

## 4. Governing Records

- [`docs/RFC/framework-composition/066-decoupled-config-and-secrets.md`](../../docs/RFC/framework-composition/066-decoupled-config-and-secrets.md)
- [`docs/adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md`](../../docs/adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md)
