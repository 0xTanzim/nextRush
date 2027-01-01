# RFC-066: `@nextrush/config` — Vendor-Agnostic, Layered, Secret-Safe Configuration

| Field | Value |
|---|---|
| **RFC ID** | `RFC-066` |
| **Template version** | `vNext` |
| **Status** | `Approved` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-31` |
| **Last updated** | `2026-12-31` |
| **Author(s)** | NextRush Core Team |
| **Proposal owner** | `@0xTanzim` |
| **Decision owner** | `@0xTanzim` |
| **Reviewers** | Core architecture, security, runtime portability |
| **Group** | `framework-composition` |
| **Affected packages** | `@nextrush/config` (new L3 package), `nextrush` (optional `./config` subpath), repo governance scripts |
| **Change type** | `Architecture`, `Public API`, `Security` |
| **Compatibility impact** | `Non-breaking` (additive package; existing `@Config` in `@nextrush/di` preserved) |
| **Implementation status** | `Complete` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | Issue `#179`, `ADR-0006`, `ADR-0023`, `ADR-0050`, `RFC-063` |

**Profile rationale:** Introduces a new publishable L3 capability package (`@nextrush/config`) spanning all runtimes (Node, Bun, Deno, Cloudflare Workers, Vercel Edge), both framework tracks (Functional and Class/DI), and sensitive credential handling (secret redaction, remote secret sources).

---

## Progress Tracker

**Work progress:** `[████████████████████]` **100%** — **6 / 6** applicable milestones complete  
**RFC status:** `Approved` · **Implementation:** `Complete` · **Updated:** `2026-12-31`  
**Current focus:** `Complete (ready for PR review)`  
**Blockers:** None

---

## 0. Revision History

- **v1.0 — `2026-12-31`**: Initial Day-Zero design and approval (resolving deferred Item #4 from `ADR-0006`, follow-up from `ADR-0023`, and Issue `#179`).  
  **Why:** Deliver a minimal-DX, zero-vendor-lock-in, secret-safe, multi-runtime configuration layer without inflating `@nextrush/di` or core bundles.

---

## 1. Summary (TL;DR)

NextRush currently has `@Config({ prefix })` in `@nextrush/di` (metadata-only DI stereotype) and `loadConfig()` in `@nextrush/dev` (CLI config), but no first-party application configuration loader or validator. Applications scatter untyped `process.env` reads across dozens of files and only discover missing or malformed variables mid-request.

`@nextrush/config` introduces **one minimal primitive (`defineConfig` sync / `loadConfig` async)** that returns **deeply frozen plain data** (`0 ns` property reads) with **zero validator lock-in** (built-in zero-dependency `env.*` field specs, any Standard Schema v1 library via `@nextrush/schema`, or any custom validator function). A single `ConfigSource` port unifies `.env` files, JSON files, runtime env, test overrides, and **remote secret managers** (with sequential `ctx.current` bootstrap chaining, bounded timeouts, and automatic `secret: true` redaction). Core has zero `node:*` imports; filesystem loaders live in `@nextrush/config/files`, Class/DI integration in `@nextrush/config/class`, and deterministic test helpers in `@nextrush/config/testing`.

**At a glance**

- **Problem:** No first-party, fail-fast, secret-safe, multi-runtime application configuration package; existing `@Config` only tags DI classes.
- **Proposal:** Standalone L3 package `@nextrush/config` with 4 subpaths (`.`, `/files`, `/class`, `/testing`), 3 validator modes (built-in `env.*`, Standard Schema v1, custom function), unified `ConfigSource` (including remote secrets), and automatic secret redaction.
- **Expected outcome:** 5-line Day-0 setup scaling cleanly to multi-slice enterprise and Cloudflare Workers apps with aggregated boot errors and AX-first `nextrush.config.v1` manifests.
- **Main cost / constraint:** Adds 1 independent L3 package (`48 -> 49` under `ADR-0050`); live secret rotation (`createLiveConfig`) and vendor-specific cloud SDK adapters are deferred to v1.x+ over the frozen v1 seam.
- **Compatibility posture:** Preserve existing behaviour (`@Config` in `@nextrush/di` and `@nextrush/dev`'s `loadConfig()` remain untouched).

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| **Config slice** | A validated, deeply frozen config object produced by `defineConfig` / `loadConfig`, optionally scoped by `prefix`. | No (new term) |
| **`ConfigSource`** | A synchronous or asynchronous provider returning raw key/value entries, optionally marked `secret: true` or `optional: true`. | No (new term) |
| **Binding config** | A per-binding memoized config reader (`defineConfig.fromBinding`) for runtimes where env arrives per-request (Cloudflare Workers). | No (new term) |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Request:** Approve `@nextrush/config` architecture, public API, 3-mode vendor-agnostic validation contract, remote secret source port, and L3 layer placement under `ADR-0050`.
- **Proposed direction:** Introduce standalone `@nextrush/config` with subpaths `.`, `/files`, `/class`, `/testing` and optional `nextrush/config` umbrella re-export.
- **Breaking change:** No
- **Migration required:** No (additive; existing `@Config` in `@nextrush/di` preserved)
- **Expected blast radius:** Low-to-moderate (new L3 `@nextrush/config` package + small L1/L2 `DI_TOKEN` carrier protocol in `@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/di`, and `@nextrush/testing`; `@nextrush/config` adds zero runtime dependency to L1/L2 packages)
- **Conditions for approval:** Zero `node:*` in root entrypoint; zero validator vendor lock-in; `0` CodeQL alerts; full multi-runtime verification (Node, Bun, Deno, Edge).

### 2.2 Decision outcome

- **Outcome:** `Approved`
- **Decision owner:** `@0xTanzim`
- **Decision date:** `2026-12-31`
- **Rationale and conditions:** Approved Day-Zero minimal-DX design (`defineConfig` / `loadConfig`, 3-mode validation, remote secret `ConfigSource`, in-place updates to `ADR-0006`, `ADR-0023`, and `ADR-0050`).

---

## 2a. Decision Drivers

Priority (highest first):

1. **Minimum cognitive load & Day-0 DX** — 5 lines to start, 1 primary primitive, progressive disclosure for files, slices, DI, Workers, and remote secrets.
2. **Zero validator vendor lock-in** — first-class support for zero-dep built-ins, any Standard Schema v1 library (Zod, Valibot, ArkType, Effect, TypeBox), and plain custom functions (Joi, Yup, Ajv, Typia, hand-written TS).
3. **Security & secret hygiene by default** — zero `process.env` mutation, defense-in-depth redaction across errors/`JSON.stringify`/`console.log`/AX manifests, fail-closed remote secret loading.
4. **Multi-runtime portability & bundle discipline** — zero `node:*` in core; Cloudflare Workers `env` binding support; zero bloat to `@nextrush/di` or `@nextrush/core`.
5. **Stage-3 & zero-`reflect-metadata` DI parity** — config objects carry the canonical `DI_TOKEN` symbol from `@nextrush/stage-meta` (`TokenCarrier<T>` in `@nextrush/types`), working directly in `static readonly inject = [dbConfig] as const`, `container.resolve(dbConfig)`, and `createTestModule().override(dbConfig).useValue(...)`. `createConfigToken<T>(name)` handles deferred/async bootstrap; `configToken()` was removed before first publish to keep one obvious golden path.

---

## 3. Problem & Motivation

### 3.1 Current state

- `packages/di/src/decorators.ts` (`Config`) marks a class with `type: 'config'` and optional `prefix` metadata, without loading or validating environment variables.
- `packages/dev/src/utils/config.ts` (`loadConfig`) loads CLI tooling configuration (`nextrush.config.ts`) only.
- `ADR-0006` explicitly deferred typed layered configuration to a post-1.0 RFC, and `ADR-0023` tracked typed configuration validation as follow-up work for `create-nextrush`.
- Dogfood evidence (`#179`) observed 36 application files touching `process.env` / `ConfigService` with 4 `.env` files and zero startup schema validation.

### 3.2 Problems

1. **PROB-01 — Late mid-request configuration failures:** Missing or malformed env vars surface on first route hit instead of failing fast at boot with all issues reported together (`E-01`).
2. **PROB-02 — Silent JS coercion & `.env` traps:** `Boolean("false") === true`, `Number("") === 0`, empty strings defeating `.default()`, `.env.local` leaking into `NODE_ENV=test`, and `$VAR` expansion corrupting passwords/bcrypt hashes (`E-02`).
3. **PROB-03 — Accidental secret exposure:** Logging or serializing config objects leaks `JWT_SECRET` or `DATABASE_URL` credentials (`E-03`).
4. **PROB-04 — Framework track & runtime fragmentation:** NestJS-style `@InjectConfig('key')` + `fs` breaks Stage 3 decorators, functional apps, and Cloudflare Workers (`E-04`).

### 3.3 Why now

Dogfooding v5 (`#179`) surfaced typed validated configuration as the highest-friction missing application capability before stable v5 adoption.

### 3.4 Evidence register

| ID | Claim / observation | Class | Source / reference | Verification state |
|---|---|---|---|---|
| E-01 | `@Config` in `@nextrush/di` records metadata only and does not load or validate env vars | `Observed` | `packages/di/src/decorators.ts:43`, `packages/di/src/metadata.ts:69` | `Verified` |
| E-02 | Dogfood app reads `process.env` across 36 files with 4 `.env` files and no schema validation | `Observed` | GitHub Issue `#179` | `Verified` |
| E-03 | `@nextrush/schema` already provides runtime-independent Standard Schema v1 execution | `Observed` | `packages/schema/src/index.ts:1-218` | `Verified` |
| E-04 | Five-layer DAG (`ADR-0050`) requires L3 capabilities to depend only downward with `workspace:^` | `Observed` | `docs/adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md` | `Verified` |

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

| ID | Goal / requirement | Priority | Acceptance condition |
|---|---|---|---|
| REQ-01 | Support 3 validator modes (built-in `env.*`, Standard Schema v1, custom fn) with identical DX | `Must` | Unit + type tests pass across built-in specs, Zod, ArkType, mock Standard Schema, and custom fn |
| REQ-02 | Fail-fast boot validation aggregating all issues into `ConfigValidationError` (`NextRushError`) with `.fix` | `Must` | Missing/invalid multi-key tests report all issues in one error with zero raw values echoed |
| REQ-03 | Unified `ConfigSource` supporting sync/async sources, `ctx.current` bootstrap chaining, `secret: true`, and `AbortSignal` timeouts | `Must` | Async remote source test reads bootstrap key from earlier source, aborts on timeout, redacts all keys |
| REQ-04 | Zero `node:*` in `@nextrush/config` root; filesystem isolated in `@nextrush/config/files` | `Must` | `validate:v5-invariants` passes; `fromBinding()` runs on Edge/Workers-style env objects |
| REQ-05 | Defense-in-depth secret redaction (`toJSON`, `util.inspect.custom`, errors, URL credentials, `describeConfig`) | `Must` | Adversarial tests verify secrets never appear in errors, `JSON.stringify`, `util.inspect`, or manifest |
| REQ-06 | Stage 3 + Legacy DI integration (`DI_TOKEN` direct injection, `createConfigToken`, `provideConfig`, `ConfigModule`) without breaking `@Config` | `Must` | `@nextrush/class` + `createTestModule().override(cfg)` tests pass |
| REQ-07 | Edge-case-safe linear `O(n)` `.env` parser + `envFiles()` skipping `.env.local` in `NODE_ENV=test` | `Must` | Property tests (`fast-check`) + adversarial tests cover BOM, CRLF, PEM, `#`, `$`, proto keys, `NODE_ENV=test` |

### 4.2 Non-goals

- **OUT-01 — Built-in YAML/TOML parsers:** Adds heavy parser/DoS surface to core; users can pass any `ConfigSource` wrapping a parser of choice.
- **OUT-02 — Cloud vendor SDKs in core:** AWS/GCP/Vault/Doppler/Infisical clients belong in separate optional adapter packages implementing `ConfigSource`.
- **OUT-03 — Live secret rotation in v1:** Deferred to v1.x (`createLiveConfig` / `ConfigRef<T>`), keeping v1's frozen-object contract minimal while reserving the snapshot seam.

### 4.3 Constraints

- **Technical:** ESM-only, Node ≥ 24, Bun, Deno, Cloudflare Workers/Edge; strict TypeScript 7 (`bun check --no-script`); `oxlint` 0 errors; CodeQL 0 alerts.
- **Project:** `ADR-0050` L3 placement, `workspace:^` dependency ranges, independent versioning, `validate:bundle-size`, `validate:v5-invariants`, `validate:architecture-boundaries`, `publint`/`attw`.

---

## 5. Impact

### 5.1 Affected surface

- **Packages / modules:** New `packages/config` (`@nextrush/config`); optional `./config` subpath in `packages/nextrush`; governance scripts (`scripts/validate-architecture-boundaries.ts`, `scripts/validate-v5-invariants.ts`, `scripts/validate-bundle-size.ts`).
- **Public APIs / contracts:** Additive `@nextrush/config`, `@nextrush/config/files`, `@nextrush/config/class`, `@nextrush/config/testing`, `nextrush/config`.
- **Runtimes / adapters:** Portable across Node, Bun, Deno, Cloudflare Workers, Vercel Edge.
- **Dependencies / integrations:** L1 dependencies `@nextrush/schema`, `@nextrush/errors`, `@nextrush/types`; optional peers `@nextrush/di`, `@nextrush/class`.

### 5.2 Explicitly not affected

- `@nextrush/di` (`@Config` stereotype untouched; unwraps `DI_TOKEN` at registration/metadata/resolve boundaries via `unwrapToken()`, `di-leaf` budget adjusted from `42_900` to `43_600` min B).
- `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, and all L4 adapters.
- `@nextrush/dev`'s `loadConfig()` CLI helper.

### 5.3 Documentation impact

- **README:** Yes — `packages/config/README.md` (ASCII-only).
- **ARCHITECTURE:** Yes — `packages/config/ARCHITECTURE.md` (with Mermaid topology/lifecycle diagrams).
- **Other docs:** In-place updates to `ADR-0006`, `ADR-0023`, `ADR-0050`, and `docs/RFC/INDEX.md`.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

| Problem | Requirement | Proposed response | Expected result |
|---|---|---|---|
| PROB-01 | REQ-01, REQ-02 | Eager boot validation via `defineConfig`/`loadConfig` collecting all issues | Instant startup failure with actionable `ConfigValidationError` |
| PROB-02 | REQ-01, REQ-07 | `emptyAsUndefined: true`, `env.bool()`/`parseEnvBool()`, `envFiles()` test guard, no `$VAR` expansion by default | Eliminates silent coercion, empty-string, and test-DB leaks |
| PROB-03 | REQ-05 | Explicit `secrets`, `env.secret()`, `source.secret: true`, heuristic masking, `toJSON`/`util.inspect.custom`, URL credential scrubbing | Secrets cannot leak through standard logging, serialization, or errors |
| PROB-04 | REQ-03, REQ-04, REQ-06 | Zero `node:*` root, `fromBinding` `WeakMap`, `DI_TOKEN` + `ConfigModule.forRoot` / `forRootAsync`, `ConfigSource` port | Single idiom works identically on Functional, Class (Stage 3), and Edge/Workers |

### 6.2 Design overview

`defineConfig(schema, options?)` runs a deterministic 5-step pipeline at boot:
1. **Collect sources** in declared order (defaulting to the active runtime environment without `node:*` imports).
2. **Merge & normalize** into a null-prototype raw map (never mutating `process.env`; recording provenance per key; converting `""` → `undefined` when `emptyAsUndefined: true`; stripping optional `prefix`).
3. **Validate** through the detected mode: built-in `env.*` field-spec map, Standard Schema v1 (`@nextrush/schema`), or custom validator function.
4. **Harden & freeze** plain objects/arrays recursively (leaving `Date`/`URL`/`RegExp`/`Map`/`Set` intact) and attach non-enumerable `toJSON`, `util.inspect.custom`, and symbol-keyed `CONFIG_META` + canonical `DI_TOKEN`.
5. **Return pure frozen data** (`Readonly<T>`). `loadConfig(...)` executes the identical pipeline asynchronously for remote secret sources and async schemas.

### 6.3 Scope of the proposal

- **Introduced:** `@nextrush/config` (`.`, `/files`, `/class`, `/testing`), `nextrush/config`.
- **Changed:** `ADR-0006`, `ADR-0023`, `ADR-0050`, `docs/RFC/INDEX.md`, workspace validators.
- **Preserved:** `@Config` in `@nextrush/di`, `loadConfig` in `@nextrush/dev`.
- **Removed / deprecated:** None.

### 6.4 Solution-space evaluation

| Candidate | Requirements fit | Compatibility / risk | Efficiency / complexity / operations | Decision |
|---|---|---|---|---|
| **A. NestJS `ConfigModule` + `@InjectConfig`** | Fails Stage 3 DI, functional track, and Workers | High risk of DI friction | Runtime `.get('a.b')` parsing; high concept count | `Rejected` |
| **B. Extend `@Config` in `@nextrush/di`** | Excludes functional track & edge; bloats `di-leaf` | Violates `ADR-0050` L2 purity | Pulls `@nextrush/schema` into DI leaf | `Rejected` |
| **C. Standalone `@nextrush/config` (`defineConfig`/`loadConfig`)** | Full fit across all 3 validator modes, runtimes, tracks, and remote secrets | Additive, zero breaking change | `0 ns` frozen reads, `< 6 kB` core, `O(n)` boot parse | `Selected` |

- **Hard constraints:** Zero `node:*` in portable core; zero validator vendor lock-in; Stage 3 decorator compatibility.
- **Selection rationale:** Candidate C minimizes Day-0 cognitive load while satisfying every runtime, security, and DI invariant.
- **Remaining uncertainty:** Exact v1.x rotation API shape (`createLiveConfig`) — safely deferred behind the frozen snapshot seam.

---

## 6a. Trade-offs

| Benefit | Accepted cost / limitation | Why this trade-off is reasonable |
|---|---|---|
| Pure frozen data (`typeof env` is exact type, `Object.keys` clean) | Metadata/DI symbols (`DI_TOKEN`, `CONFIG_META`) are non-enumerable; `describeConfig(env)` is a standalone function; `configToken()` removed in favor of direct `[env]` injection | Prevents property collisions with user schema keys and keeps one obvious DI path |
| Sync `defineConfig` golden path | Async sources/schemas require `await loadConfig(...)` | Avoids viral top-level `await` for 95% of apps while keeping async failure explicit |
| No built-in YAML or cloud SDKs | Users pass a small `ConfigSource` adapter for YAML/Vault/AWS | Keeps core `< 6 kB`, zero supply-chain bloat, zero YAML DoS surface |

---

## 7. Architecture

### 7.1 Current architecture (before)

```mermaid
flowchart LR
    ENV["process.env / .env files"] --> APP["App files (36 scattered reads)"]
    DI["@Config() in @nextrush/di"] -. "metadata tag only" .-> APP
```

### 7.2 Proposed architecture (after)

```mermaid
flowchart LR
    subgraph Sources["ConfigSource Pipeline (ordered, last wins)"]
        S1["envFiles() (@nextrush/config/files)"]
        S2["Runtime Env / Binding"]
        S3["Remote Secret Source (ctx.current, signal, secret:true)"]
        S1 --> S2 --> S3
    end

    subgraph Core["@nextrush/config (L3, 0 node:*)"]
        MERGE["Null-Proto Merge + Prefix Strip + Empty Normalization"]
        VAL["3-Mode Validator (env.* | Standard Schema | Custom Fn)"]
        FREEZE["Cycle-Safe Freeze + Redaction (toJSON / inspect) + AX Meta"]
        MERGE --> VAL --> FREEZE
    end

    Sources --> MERGE
    FREEZE --> FUNC["Functional App (env.PORT)"]
    FREEZE --> CLASS["@nextrush/config/class (DI_TOKEN / ConfigModule)"]
    FREEZE --> AX["describeConfig() -> nextrush.config.v1"]
```

### 7.3 Architecture rationale

- **Ownership:** `@nextrush/config` owns parsing, merging, validation, freezing, redaction, and provenance metadata. `@nextrush/config/files` owns filesystem access. `@nextrush/config/class` owns DI registration.
- **Boundaries:** Core never imports `node:*`, `@nextrush/di`, or `@nextrush/class`. Dependencies point strictly downward (`L3 -> L1`).
- **Data / control flow:** Untrusted external inputs cross the validation boundary once at boot; downstream code reads immutable frozen values only.
- **Failure domains:** Source I/O failures (`ConfigSourceError`) are distinct from schema failures (`ConfigValidationError`); remote timeouts cancel via `AbortSignal`.

---

## 7a. Architecture Invariants

| Invariant | Treatment | Evidence / canonical source | Rationale if changed |
|---|---|---|---|
| Five-layer downward-only DAG (`L1..L5`) | `Extended` (`48 -> 49` public packages) | `docs/adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md` | Additive L3 package |
| Zero `node:*` in portable entrypoints | `Preserved` | `scripts/validate-v5-invariants.ts` | Filesystem isolated in `/files` |
| `NextRushError` structured errors (`validate:ax-errors`) | `Preserved` | `packages/errors/src/base.ts` | All config errors subclass `NextRushError` |
| Zero `reflect-metadata` / Stage 3 DI parity | `Preserved` | `packages/di/src/metadata.ts` | Unwraps `DI_TOKEN` before `'token' in spec`; direct `[dbConfig]` works with `static readonly inject` |

---

## 8. Detailed Design

### 8.1 Public API / contract

**Contract status:** `Proposed new contract`

```ts
// @nextrush/config (root — L1 portable, 0 node:*)
export function defineConfig<TSchema extends ConfigSchemaInput>(
  schema: TSchema,
  options?: DefineConfigOptions<InferConfigOutput<TSchema>>
): Readonly<InferConfigOutput<TSchema>>;

export namespace defineConfig {
  export function fromBinding<TSchema extends ConfigSchemaInput>(
    schema: TSchema,
    options?: BindingConfigOptions<InferConfigOutput<TSchema>>
  ): (binding: Record<string, unknown>) => Readonly<InferConfigOutput<TSchema>>;
}

export function loadConfig<TSchema extends ConfigSchemaInput>(
  schema: TSchema,
  options?: LoadConfigOptions<InferConfigOutput<TSchema>>
): Promise<Readonly<InferConfigOutput<TSchema>>>;

export const env: {
  string(opts?: StringFieldOptions): EnvFieldSpec<string>;
  number(opts?: NumberFieldOptions): EnvFieldSpec<number>;
  int(opts?: NumberFieldOptions): EnvFieldSpec<number>;
  port(opts?: PortFieldOptions): EnvFieldSpec<number>;
  bool(opts?: BoolFieldOptions): EnvFieldSpec<boolean>;
  url(opts?: UrlFieldOptions): EnvFieldSpec<string>;
  enum<const T extends readonly [string, ...string[]]>(
    values: T,
    opts?: EnumFieldOptions<T[number]>
  ): EnvFieldSpec<T[number]>;
  csv(opts?: CsvFieldOptions): EnvFieldSpec<readonly string[]>;
  json<T = unknown>(opts?: JsonFieldOptions<T>): EnvFieldSpec<T>;
  secret(opts?: SecretFieldOptions): EnvFieldSpec<string>;
};

export function parseEnvText(text: string, options?: ParseEnvTextOptions): Record<string, string>;
export function parseEnvBool(value: unknown): boolean;
export function parseEnvPort(value: unknown): number;
export function parseEnvCsv(value: unknown): string[];
export function parseEnvJson<T = unknown>(value: unknown): T;
export function describeConfig(config: object): ConfigManifestV1;
export function redactValue(value: unknown): string;

export class ConfigError extends NextRushError {}
export class ConfigValidationError extends ConfigError {}
export class ConfigSourceError extends ConfigError {}

// @nextrush/config/files (Node / Bun / Deno only — isolates node:fs)
export function envFiles(paths?: readonly string[], options?: EnvFilesOptions): ConfigSource[];
export function jsonFile(filePath: string, options?: JsonFileOptions): ConfigSource;

// @nextrush/config/class (optional peer @nextrush/di, @nextrush/class)
export function createConfigToken<T extends object>(name: string): Token<T>;
export function provideConfig(...configs: readonly object[]): ProviderRegistration[];
export class ConfigModule {
  static forRoot(configs: readonly object[], options?: { readonly global?: boolean }): DynamicModule;
}

// @nextrush/config/testing
export function createTestConfig<TSchema extends ConfigSchemaInput>(
  schema: TSchema,
  overrides?: Record<string, unknown>,
  options?: Omit<DefineConfigOptions<InferConfigOutput<TSchema>>, 'from'>
): Readonly<InferConfigOutput<TSchema>>;
```

### 8.2 Internal components and responsibilities

| Component | Responsibility | Owns state/resources? | Depends on |
|---|---|---|---|
| `env-parser.ts` | Linear `O(n)` `.env` text parser (BOM, CRLF, quotes, PEM, proto-key guard) | No | None |
| `coercers.ts` | Pure `parseEnvBool`, `parseEnvPort`, `parseEnvCsv`, `parseEnvJson`, built-in `env.*` field specs | No | None |
| `redaction.ts` | Heuristic + explicit secret detection, URL credential scrubbing, `toJSON`/`util.inspect.custom`, cycle-safe `deepFreeze` | No | None |
| `validator.ts` | 3-mode validator dispatch (`env.*` map, Standard Schema via `@nextrush/schema`, custom fn) + typo suggestions | No | `@nextrush/schema` |
| `engine.ts` | Sync `defineConfig`, async `loadConfig`, `fromBinding` (`WeakMap`), sequential `ConfigSource` + `AbortSignal` | `WeakMap` per binding reader | `validator.ts`, `redaction.ts`, `errors.ts` |
| `files.ts` | `envFiles()`, `jsonFile()`, `NODE_ENV=test` `.env.local` guard | Reads disk synchronously at boot | `node:fs`, `node:path`, `env-parser.ts` |
| `class.ts` | `createConfigToken`, `provideConfig`, `ConfigModule.forRoot` / `forRootAsync` | No | `@nextrush/types`, `@nextrush/stage-meta` (zero runtime dep on `@nextrush/di` or `@nextrush/class`) |
| `testing.ts` | `createTestConfig` (zero-FS, isolated) | No | `engine.ts` |

### 8.5 Error handling and failure semantics

| Condition | Expected behaviour | Observable result | Recovery / cleanup |
|---|---|---|---|
| Missing/invalid keys | Collect all issues across all fields before throwing | `ConfigValidationError` (`CONFIG_VALIDATION_FAILED`, `issues[]`, `.fix`, zero raw values) | Process exits cleanly before listening |
| Async source/schema in `defineConfig` | Reject synchronously with actionable fix | `ConfigError` (`CONFIG_ASYNC_REQUIRED`) | Switch call to `await loadConfig(...)` |
| Remote source timeout or network failure | Abort `signal`, fail-closed unless `optional: true` | `ConfigSourceError` (`CONFIG_SOURCE_FAILED` / `CONFIG_SOURCE_TIMEOUT`) | Clear timers in `finally` |
| Malformed `.env` / JSON file | Fail-fast with file path and line number | `ConfigSourceError` (`CONFIG_FILE_PARSE_FAILED`) | None |

### 8.6 Edge cases and boundaries

| Scenario | Expected behaviour | Verification reference |
|---|---|---|
| `DEBUG=false`, `DEBUG=0`, `DEBUG=no`, `DEBUG=maybe` | `false`, `false`, `false`, validation error | REQ-01 |
| `REDIS_URL=` with `.default('redis://local')` | Treated as `undefined` → uses default | REQ-01 |
| `NODE_ENV=test` with `.env.local` present on disk | `.env.local` skipped automatically | REQ-07 |
| Password `p$ss#123` inside quotes in `.env` | Preserved verbatim (`#` not comment, `$ss` not expanded) | REQ-07 |
| `JSON.stringify(cfg)` / `util.inspect(cfg)` on secret fields & `postgres://u:p@h` | Emits `"[REDACTED]"` / `"postgres://u:[REDACTED]@h"` | REQ-05 |
| `DATABSE_URL=...` typo when `DATABASE_URL` has default | Near-miss warning surfaced in `describeConfig(cfg)` | REQ-02 |
| Remote source reads `ctx.current.AWS_REGION` and returns `secret: true` keys | Keys merged and auto-redacted | REQ-03 |

### 8.8 Resource and performance considerations

- All parsing, merging, validation, and freezing run **once at boot** (`O(N)` in total env bytes + key count).
- Steady-state request reads (`config.PORT`) are plain frozen property accesses (`0` allocations, `0` wrapper overhead).
- `defineConfig.fromBinding` caches per Workers `env` reference in a `WeakMap` so steady-state Workers requests perform a single `WeakMap.get` lookup (`O(1)`) without leaking memory across isolates.

---

## 9. Alternatives Considered

### 9.1 NestJS-style `ConfigModule` + `ConfigService.get()` + `@InjectConfig`
Rejected: breaks Stage 3 decorators and zero-`reflect-metadata` DI, forces stringly-typed dot lookups, and excludes functional and edge apps.

### 9.2 Extending `@Config` inside `@nextrush/di`
Rejected: pulls `@nextrush/schema` into `di-leaf` (`41.8 kB` budget), violates `ADR-0050` L2 minimalism, and leaves the functional track without config.

### 9.3 Status quo / do nothing
Rejected: leaves 36-file apps hand-rolling `dotenv` + untyped `process.env` reads with late mid-request crashes and accidental secret leaks (`#179`).

---

## 10. Rejected Ideas

- **Implicit `DATABASE_POOL_SIZE -> database.pool.size` underscore splitting** — rejected because multi-word keys produce unpredictable nested paths; explicit `{ prefix: 'DATABASE_' }` is deterministic and reversible.
- **Wrapping foreign field nodes inside `z.object({ A: secret(z.string()) })`** — rejected because Zod/Valibot/ArkType object constructors reject non-native field objects; `secrets: readonly (keyof T)[]` + `env.secret()` + `source.secret: true` works across every validator.
- **Mutating `process.env` when loading `.env` files** — rejected because global mutation breaks test isolation and hides undeclared reads.

---

## 11. Risks & Mitigations

| ID | Failure scenario | Likelihood / impact | Detection / mitigation | Owner / residual risk |
|---|---|---|---|---|
| RISK-01 | Heuristic secret regex misses a custom-named secret (e.g. `STRIPE_SIGNING_SALT`) | Medium / High | Combine explicit `secrets: [...]`, `env.secret()`, `source.secret: true`, and heuristic patterns (`*SECRET*`, `*TOKEN*`, `*PASSWORD*`, `*KEY*`, `*SALT*`, `*CREDENTIAL*`, URL userinfo) | Core team; document explicit tagging |
| RISK-02 | `node:fs` accidentally imported by root `@nextrush/config` | Low / High | Enforce via `validate:v5-invariants` (`l1-node-import` / `l1-dist-node-import`) and `validate:bundle-size` neutral bundle check | Core team; mechanically gated |
| RISK-03 | `deepFreeze` breaks class instances returned by custom transforms (e.g. `new URL(...)`) | Low / Medium | Freeze plain objects (`proto === Object.prototype || proto === null`) and arrays only, with `WeakSet` cycle guard | Core team; unit-tested |

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

| Surface | Impact | Evidence / rationale |
|---|---|---|
| Public API / types | `Additive` | New `@nextrush/config` package + optional `nextrush/config` subpath |
| Runtime / adapters | `Compatible` | Portable core; L1/L2 changes limited to the `DI_TOKEN` carrier protocol (`@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/di`, `@nextrush/testing`) |
| Configuration / errors | `Additive` | Existing `@Config` (`@nextrush/di`) and `loadConfig` (`@nextrush/dev`) untouched |
| Downstream packages / plugins | `None` | Opt-in package |

---

## 13. Cross-Cutting Concerns

- **Security:** Prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`), linear `O(n)` `.env` parsing (no ReDoS), bounded `maxBytes`/`maxKeys`, default secret redaction, fail-closed remote sources, `pnpm security:codeql` (`0 alerts`).
- **AX-First:** `ConfigValidationError` emits structured `code`, `issues`, and copy-pasteable `.fix`; `describeConfig(cfg)` emits `nextrush.config.v1` JSON without secrets.

---

## 14. Success Metrics

- Root `@nextrush/config` minified bundle `< 8 kB` (`< 3 kB` gzip) and `0` `node:*` imports in `dist/index.js`.
- All 3 validator modes (built-in `env.*`, Standard Schema v1 with Zod & ArkType, custom fn) verified by unit + property (`fast-check`) tests.
- Multi-runtime parity verified on Node 26, Bun 1.5, and Deno 2.9 (`0` failures), `publint --strict` + `attw` clean, `pnpm security:codeql` `0` alerts.

---

## 15. Implementation Plan & Testing

| ID | Milestone | Status | Exit condition | Evidence |
|---|---|---|---|---|
| M0 | RFC-066 & in-place updates to `ADR-0006` and `ADR-0023` | ✅ Done | RFC registered in `docs/RFC/INDEX.md`; `ADR-0006` and `ADR-0023` updated in place (`2026-12-31`) | `docs/RFC/framework-composition/066-decoupled-config-and-secrets.md`, `docs/RFC/INDEX.md` |
| M1 | Portable core `@nextrush/config` (`.`) | ✅ Done | 3-mode validator, `env.*`, `parseEnvText`, `ConfigSource` (`ctx.current`, `AbortSignal`, `secret: true`), `fromBinding`, redaction, `describeConfig`, TDD + `fast-check` tests green | `packages/config/src/{index,engine,validator,coercers,env-parser,redaction,errors}.ts`, `15/15` core tests |
| M2 | File loaders (`@nextrush/config/files`) | ✅ Done | `envFiles()`, `jsonFile()`, `NODE_ENV=test` `.env.local` guard, strict `node:fs` isolation | `packages/config/src/files.ts`, `files-source.test.ts` (`3/3`), `validate:v5-invariants` |
| M3 | Class/DI & testing subpaths (`/class`, `/testing`) | ✅ Done | Direct `DI_TOKEN` injection (`configToken` removed), `createConfigToken`, `provideConfig`, `ConfigModule.forRoot` / `forRootAsync`, `createTestConfig`, Stage 3 + Legacy tests | `packages/config/src/{class,testing}.ts`, `class-di-and-testing.test.ts` |
| M4 | Governance, umbrella subpath (`nextrush/config`) & security/runtime gates | ✅ Done | `ADR-0050` updated (`48 -> 49`), all repo validators + `publint`/`attw` + `CodeQL` + Node/Bun/Deno green | `packages/nextrush/src/config.ts`, `validate:*`, `publint`/`attw`, Deno 2.9.9, Bun 1.5.0, CodeQL |
| M5 | Package docs, architecture diagrams & changeset | ✅ Done | `README.md` (ASCII), `ARCHITECTURE.md` (Mermaid), `agent-manifest.json`, changeset | `packages/config/{README.md,ARCHITECTURE.md,agent-manifest.json}`, `.changeset/nextrush-config-initial.md` |

---

## 16. Rollback & Recovery

Purely additive independent L3 package. Rollback is reverting the feature branch / unpublishing the prerelease package with zero impact on any existing package.

---

## 17. Future Work

1. **Live secret rotation (`createLiveConfig` / `ConfigRef<T>` + `reload()` + `onRotate`):** Atomic frozen-snapshot swap for HashiCorp Vault dynamic leases, AWS RDS IAM tokens, and Kubernetes projected secret volumes.
2. **Official remote secret adapter packages (implementing `ConfigSource`):** `@nextrush/config-aws`, `@nextrush/config-vault`, `@nextrush/config-gcp`, `@nextrush/config-doppler`, `@nextrush/config-infisical`.
3. **CLI & AX doctor integration:** `nextrush config emit-example` to generate `.env.example` from `env.*` / Standard JSON Schema, plus `nextrush doctor` CI env validation via `nextrush.config.v1`.
4. **Scaffolder adoption (`ADR-0023`):** Migrate `create-nextrush` generated templates from `dotenv/config` to `@nextrush/config`.

---

## 18. Open Questions

- None blocking v1 implementation. Live rotation (`ConfigRef<T>`) design will be finalized in a v1.x revision of this RFC once v1 adoption evidence is gathered.

---

## 19. Decisions Log

| Date | Decision | Owner | Reference |
|---|---|---|---|
| `2026-12-31` | Adopt standalone L3 `@nextrush/config` with 3 vendor-agnostic validator modes, unified `ConfigSource` with `ctx.current` + `secret: true`, pure frozen data return, and in-place updates to `ADR-0006`, `ADR-0023`, `ADR-0050` | `@0xTanzim` | Issue `#179`, `RFC-066` |

---

## 20. References

- GitHub Issue `#179`: `[Feature]: @nextrush/config — type-safe, validated, namespaced configuration`
- [`docs/adr/release-process/ADR-0006-deferred-1x-features.md`](../../adr/release-process/ADR-0006-deferred-1x-features.md)
- [`docs/adr/scaffolding/ADR-0023-scaffolder-dx-environment-manifest-deno.md`](../../adr/scaffolding/ADR-0023-scaffolder-dx-environment-manifest-deno.md)
- [`docs/adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md`](../../adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md)
- [`packages/schema/src/index.ts`](../../../packages/schema/src/index.ts)
- [`packages/identity/auth/package.json`](../../../packages/identity/auth/package.json)
