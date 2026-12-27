# dev-tooling

## Purpose

The `@nextrush/dev` local-development lifecycle contract: the CLI (`dev`, `build`, `generate`,
`codemod`), the SWC-everywhere TypeScript compilation with guaranteed decorator-metadata emission
(so DI works), cross-runtime process spawning and native-watcher auto-restart, the incremental
build cache, type-declaration emission, the cross-runtime loader-resolution strategy, and the
toolchain's diagnostics and verification bar. This capability defines what the tooling guarantees a
developer across Node, Bun, and Deno — observable behavior that must hold identically where a
runtime supports it, and degrade with an actionable message where it does not.

## Requirements

### Requirement: Production build is correct and metadata-emitting on every supported runtime
`nextrush build` SHALL, on each supported runtime (Node, Bun, Deno), transform every discovered
TypeScript source file to a correct output file with decorator metadata emitted (so DI resolves at
runtime). The Deno build path MUST operate on the discovered files' actual paths (never pass a
file descriptor object where a path string is expected), and every runtime MUST map extensions
identically: `.ts`/`.tsx` → `.js`, `.mts` → `.mjs`, `.cts` → `.cjs`. A runtime whose decorator-
metadata emission cannot be guaranteed MUST be documented as experimental rather than claimed stable.

#### Scenario: Deno build transforms all files without a path-type error
- **WHEN** `nextrush build` runs under Deno against a project with `.ts`/`.mts`/`.cts` sources
- **THEN** each source is transformed to its correctly-mapped output file and the build exits 0, with no `ERR_INVALID_ARG_TYPE` from a path helper

#### Scenario: Decorator metadata is present in built output on each runtime
- **WHEN** a decorated class is built via `nextrush build` under Node, Bun, and Deno
- **THEN** the emitted output contains the `design:paramtypes` reflection metadata required for DI on every runtime whose build path is documented as stable

#### Scenario: A runtime that cannot guarantee metadata is labelled experimental
- **WHEN** a runtime's decorator-metadata emission is not covered by an automated conformance test
- **THEN** its build path is documented as "experimental", not "stable", in the README and support matrix

### Requirement: The incremental build cache survives a clean build
The build cache SHALL be stored outside the output directory so that `--clean` (default enabled)
and `--cache` (default enabled) are orthogonal. A warm rebuild with unchanged sources MUST skip
re-transforming cached files.

#### Scenario: Cache persists across default builds
- **WHEN** `nextrush build` is run twice in a row with default options (clean and cache both on) and no source changes
- **THEN** the second build reports the unchanged files as cached/skipped rather than re-transforming every file

#### Scenario: Changed source invalidates only its own cache entry
- **WHEN** one source file changes between two default builds
- **THEN** only that file (and dependents that must re-emit) is re-transformed; the rest are served from cache

### Requirement: Declaration emission is controlled solely by the dts option
`.d.ts` generation SHALL be gated only on the `dts` option, independent of `decoratorMetadata`.
Emitted declarations MUST sit at the same relative layout as their corresponding `.js` outputs.

#### Scenario: Disabling decorator metadata still emits declarations
- **WHEN** `nextrush build --no-decorator-metadata` runs with `--dts` (default on)
- **THEN** `.d.ts` files are still generated

#### Scenario: Declarations mirror the JS output layout for nested sources
- **WHEN** a project with nested source directories is built
- **THEN** each `.d.ts` is emitted beside its corresponding `.js` at the same relative path

### Requirement: Node built-in module access is type-checked
Access to Node built-ins (`node:fs`, `node:path`, `node:child_process`, …) SHALL be typed so
`tsc` verifies their usage, while preserving the variable-specifier import pattern that prevents
bundlers from stripping the `node:` prefix (required for Deno loading).

#### Scenario: Misusing a built-in fails type-check
- **WHEN** code passes a non-string value where a `node:path` API expects a string
- **THEN** `tsc --noEmit` reports a type error rather than compiling clean

#### Scenario: Built ESM keeps the node: prefix
- **WHEN** the package is built and inspected
- **THEN** dynamic imports of built-ins retain the `node:` prefix so the output loads under Deno

### Requirement: Dev server startup and restart are verified against a live server
The dev integration test suite SHALL assert that `nextrush dev` produces a server that actually
serves a request, and that editing a watched source file restarts the server and serves the
updated behavior. Per-package line coverage MUST be at or above 90%.

#### Scenario: Started dev server answers a request
- **WHEN** the dev integration test starts `nextrush dev` against a fixture app
- **THEN** an HTTP request to the server's port returns the expected response (not merely a startup banner)

#### Scenario: Editing a watched file restarts and serves the change
- **WHEN** a watched source file is modified while `nextrush dev` runs
- **THEN** the server restarts and a subsequent request reflects the change

### Requirement: The dev server reports child crashes and shuts down cleanly
`nextrush dev` SHALL surface a child (application) process crash with an actionable message and a
non-zero exit code, and on receiving `SIGINT`/`SIGTERM` MUST terminate the child (and its descendant
application process) and await its exit before the parent exits.

#### Scenario: An application startup crash is reported
- **WHEN** the spawned application exits with an error at startup
- **THEN** the dev CLI prints an actionable error and exits non-zero rather than hanging or exiting 0 silently

#### Scenario: Ctrl-C awaits child termination before exiting
- **WHEN** the developer sends `SIGINT` to `nextrush dev`
- **THEN** the child (and descendant app) is terminated and reaped, and the port is released, before the CLI process exits

### Requirement: File watching is portable and guarded
For Node, `nextrush dev` SHALL default to bare `--watch` (portable across platforms). It MUST use
`--watch-path` only for explicitly-provided `--watch <path>` arguments, guarded by platform/Node-
version support, and MUST fall back to bare `--watch` with a one-line warning where `--watch-path`
is unsupported rather than crashing with a raw platform error.

#### Scenario: Default Node dev uses bare --watch
- **WHEN** `nextrush dev` runs on Node with no explicit `--watch` argument
- **THEN** the spawned command uses bare `--watch`, not `--watch-path`

#### Scenario: Unsupported --watch-path falls back with a warning
- **WHEN** the developer passes `--watch <path>` on a platform/Node version where `--watch-path` is unsupported
- **THEN** the CLI falls back to bare `--watch` and prints a one-line warning instead of throwing `ERR_FEATURE_UNAVAILABLE_ON_PLATFORM`

### Requirement: Diagnostics are actionable for missing runtimes and invalid config
When `nextrush dev`/`build` targets a runtime whose binary is not installed, the CLI SHALL emit an
actionable message naming the runtime and how to proceed, rather than a raw `spawn … ENOENT`. A
malformed project config file MUST produce a warning rather than being silently ignored.

#### Scenario: Missing target runtime binary is explained
- **WHEN** a project targets Bun (via its adapter) but `bun` is not on PATH and the CLI attempts to spawn it
- **THEN** the error names Bun, states it is not installed, and suggests installing it or running under Node

#### Scenario: Malformed config surfaces a warning
- **WHEN** a `nextrush.config.ts` fails to load or parse
- **THEN** the CLI warns that the config was ignored (naming the reason) rather than silently falling back to defaults

### Requirement: SWC loader path resolution is deterministic across install layouts
The dev SWC loader path SHALL resolve to the `@nextrush/dev` package's own `dist/` directory
regardless of whether an ancestor directory in the install path is named `dist`.

#### Scenario: A `dist`-named ancestor does not misresolve the loader
- **WHEN** `@nextrush/dev` is installed under a path containing an ancestor directory named `dist`
- **THEN** the loader path resolves to the package's own `dist/loaders/` and `nextrush dev` starts without a module-not-found error

### Requirement: The import codemod preserves comments and untargeted imports
`nextrush codemod consolidate-imports` SHALL rewrite only the targeted class-model specifiers
(`@nextrush/decorators`, `@nextrush/controllers` → `nextrush/class`) and MUST preserve leading
comments (license/header), untargeted imports, and their relative position.

#### Scenario: A license header is preserved above the imports
- **WHEN** the codemod runs on a file that begins with a `/* license */` header followed by shim imports
- **THEN** the header remains at the top of the file and only the targeted imports are consolidated

#### Scenario: Untargeted imports are left untouched
- **WHEN** the codemod runs on a file containing imports from packages other than the shim packages
- **THEN** those imports are left byte-for-byte unchanged

### Requirement: Path composition behaves identically across runtimes
The cross-runtime `resolvePath`/`joinPath` helpers SHALL produce identical results across Node,
Bun, and Deno for the same inputs, including `..` collapsing and absolute-segment handling.

#### Scenario: Absolute and parent segments resolve identically on Deno and Node
- **WHEN** `resolvePath` is called with the same inputs (including `..` and an absolute later segment) under Node and under Deno
- **THEN** both runtimes return the same resolved path

### Requirement: Toolchain dependencies are reproducible
The `@nextrush/dev` package SHALL declare no unused runtime dependency, and MUST pin its
compilation-critical dependencies (`@swc/core`) to tight version ranges so tool builds are
reproducible. The package MUST NOT declare a TypeScript compiler package as a runtime dependency for
its dev-time transpilation, so the dev loader cannot break when the workspace TypeScript major
changes.

#### Scenario: No unused runtime dependency is declared
- **WHEN** the package's declared runtime dependencies are checked against actual source imports
- **THEN** every declared runtime dependency is referenced

#### Scenario: Compilation-critical dependencies are pinned
- **WHEN** the package manifest is inspected
- **THEN** `@swc/core` uses an exact or tightly-bounded version range rather than an open caret

#### Scenario: No TypeScript-compiler runtime dependency is declared
- **WHEN** the package's declared runtime dependencies are inspected
- **THEN** neither `typescript` nor `@swc-node/register` appears, so the dev loader carries no dependency on the TypeScript compiler's JavaScript API

### Requirement: The dev runtime loader is independent of the TypeScript JS API
The dev-time TypeScript loader that `nextrush dev` installs into the spawned application process SHALL
transform project sources to runnable JavaScript with decorator metadata emitted (`design:paramtypes`),
so constructor-injection DI resolves at runtime. The loader MUST NOT load the TypeScript compiler's
JavaScript API at runtime, so it works unchanged on any installed TypeScript major — including
TypeScript 7, whose main entry no longer exposes that API. The loader stays a Node-only dev path: the
build path and cross-runtime behavior are unchanged.

#### Scenario: Decorated classes resolve DI under nextrush dev
- **WHEN** `nextrush dev` starts an application containing a decorated class whose constructor dependency is injected
- **THEN** the application serves requests and the injected dependency resolves, with the transformed module carrying `design:paramtypes` metadata

#### Scenario: The dev loader runs under TypeScript 7
- **WHEN** the workspace TypeScript is TypeScript 7 and `nextrush dev` starts a TypeScript application
- **THEN** the process starts and serves requests without a TypeScript-JS-API initialization error

#### Scenario: The dev transform needs no TypeScript compiler dependency
- **WHEN** `@nextrush/dev`'s dependency tree is inspected
- **THEN** the dev-time transform is provided by `@swc/core` and no `@swc-node/register` (or other package that imports the TypeScript JS API) is present

### Requirement: Build concurrency scales to available CPUs
The SWC build SHALL derive its transform concurrency from the host's available parallelism (capped
to a safe maximum) rather than a hardcoded constant, verified by measurement before adoption.

#### Scenario: Concurrency reflects available parallelism
- **WHEN** `nextrush build` runs on a multi-core host
- **THEN** the number of concurrent transforms is derived from available parallelism (capped, e.g. at 8), not fixed at a constant

### Requirement: The Deno dev/build spawn loads the project .env file
`@nextrush/dev` SHALL pass `--env-file=.env` to the Deno binary when spawning the dev server or
build for a Deno project, when a `.env` file exists in the project directory. This makes
`nextrush dev`/`nextrush build` load `.env` for Deno projects, matching how Node/Bun projects load it
via the generated entrypoint's `dotenv` import. The flag MUST be added to the scoped permission set
(`--allow-net --allow-read --allow-env`), never with blanket `-A`.

#### Scenario: Deno dev spawn includes --env-file
- **WHEN** `buildDevArgs` builds arguments for a `deno` runtime with a `.env` file present
- **THEN** the args include `--env-file=.env` alongside the scoped `--allow-*` permissions

#### Scenario: Existing process env is not overwritten
- **WHEN** a Deno dev/build spawn runs with `--env-file=.env` and the process environment already has a variable also present in `.env`
- **THEN** the existing process value is preserved (Deno's `--env-file` does not overwrite), so toolchain-injected `PORT`/`NODE_ENV` still win in dev

### Requirement: Declaration emission survives a compiler major-line change

The declaration pass in `nextrush build` SHALL emit `.d.ts` output from the TypeScript compiler that
`@nextrush/dev` itself resolves, independent of that compiler's packaging layout — including a
compiler distributed as native per-platform binaries, published as an ES module, or without the
historical `tsserver` entry point. The pass MUST use the resolved local compiler rather than a
`PATH`-looked-up or network-fetched one, and MUST fail the build with an actionable message when no
usable compiler can be resolved, never silently skipping declaration output while reporting success.

#### Scenario: Declarations are emitted with a natively distributed compiler

- **WHEN** the TypeScript version resolved by `@nextrush/dev` is distributed as a platform-native binary rather than a JavaScript entry point
- **THEN** `nextrush build --dts` still produces `.d.ts` files at the same relative layout as their corresponding `.js` outputs

#### Scenario: An unresolvable compiler fails loudly

- **WHEN** no local TypeScript compiler can be resolved for the declaration pass
- **THEN** the build exits non-zero with a message naming the missing package and the install command, and it does not report a successful build with declarations silently absent

#### Scenario: The declaration pass ignores an unrelated compiler on PATH

- **WHEN** a different TypeScript version is available on the host `PATH` than the one `@nextrush/dev` resolves
- **THEN** the declaration pass uses the resolved local compiler, so declared output does not vary with the host environment

### Requirement: Production build outputs native ESM companion package.json and serverless bridge

`nextrush build` SHALL on each build emit a companion `dist/package.json` with `{"type": "module"}` ensuring isolated cloud task roots (such as AWS Lambda `/var/task` or Vercel task directories) execute `.js` outputs as native ECMAScript Modules without CommonJS syntax errors. When `--serverless` is enabled or `@nextrush/adapter-serverless` is present, `nextrush build` SHALL also emit a dual-entry `dist/index.mjs` re-export bridge so handlers configured for `index.handler` or `index.mjs.handler` resolve seamlessly. Entrypoint discovery SHALL recognize `.mts` extensions alongside `.ts`.

#### Scenario: Default build emits companion package.json with type module
- **WHEN** `nextrush build` compiles an application to `dist/`
- **THEN** `dist/package.json` exists with `"type": "module"` and preserves any pre-existing custom properties

#### Scenario: Serverless build emits dual-entry mjs bridge
- **WHEN** `nextrush build --serverless` runs or `@nextrush/adapter-serverless` is in dependencies
- **THEN** `dist/index.mjs` is emitted re-exporting the primary JavaScript entrypoint

#### Scenario: Entrypoint discovery supports .mts extensions
- **WHEN** a project defines an entrypoint using `.mts` (such as `src/index.mts` or `package.json` main ending in `.mjs`)
- **THEN** `findEntry()` discovers the `.mts` entrypoint without requiring explicit CLI arguments

### Requirement: PTY-safe always-JSON CLI projections and stdout isolation
`@nextrush/dev` agent commands (`tree`, `routes`, `middleware`, `inspect`, `doctor`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `check`, `docs`, `search`, `schema`, `agent-init`) SHALL emit `schema: 'nextrush.cli.v1'` JSON to `stdout` by default regardless of `stdout.isTTY` (using `--plain` for human output) and intercept `process.stdout.write` during entry import and request execution so user `console.log()` calls never corrupt JSON output.

#### Scenario: User console.log during import and request execution does not break JSON stdout
- **GIVEN** an application entry and middleware that both invoke `console.log('debug text')`
- **WHEN** `nextrush request /users --trace` runs inside a PTY (`isTTY === true`)
- **THEN** raw `stdout` SHALL parse as valid `nextrush.cli.v1` JSON with zero leading log text, and captured log lines SHALL appear inside the structured trace report

### Requirement: Universal functional and class entry loading with port-capture fallback
`@nextrush/dev` SHALL resolve functional `Application` exports, `@Module` classes, `RegisteredApplication` instances, and zero-arg factories without requiring live database boot for static inspection, while intercepting legacy top-level `serve()` / `listen()` calls via `AX_CAPTURE` so CLI commands never bind ports or hang.

#### Scenario: Functional app with top-level serve(app) is inspected without port binding
- **GIVEN** a functional application whose `src/index.ts` calls `await serve(app, { port: 8080 })`
- **WHEN** `nextrush inspect src/index.ts` or `nextrush routes src/index.ts` executes
- **THEN** the CLI SHALL capture `app`, print valid `nextrush.cli.v1` JSON, bind zero TCP ports, and exit `0` promptly

### Requirement: Workspace Project Model and pre-flight check receipt
`nextrush doctor --env` SHALL build `nextrush.project.v1` checking ESM `"type": "module"`, `tsconfig.json` decorator alignment, duplicate `@nextrush/*` copies in `node_modules`, and runtime engine compatibility, while `nextrush check` SHALL run `doctor --strict` and lockfile-guarded `diff` to emit a single `nextrush.receipt.v1` exit gate.

#### Scenario: Duplicate NextRush package versions or lockfile divergence are diagnosed deterministically
- **GIVEN** a workspace with mismatched `@nextrush/core` copies or a lockfile that diverged from `HEAD`
- **WHEN** `nextrush doctor --env` or `nextrush diff --base HEAD` runs
- **THEN** the CLI SHALL exit `1` with a structured `nextrush.error.v1` code and concrete remediation rather than an opaque module error

### Requirement: Built-in fresh-process and wire-loopback CLI benchmarking
`@nextrush/dev` SHALL provide `nextrush benchmark` executing in isolated child processes (`inproc-fresh-process` by default, `wire-loopback` via `--wire --connections <n>`) with `--runs` process repetitions (default `1` standalone, `3` for `--base`/`--baseline`), `--quick`, `--save`, `--baseline`, `--base`, `--threshold`, `--exclude`, `--force-compare`, `--fail-on-error`, and `--plain` aligned tables, honoring `SIGINT`/`SIGTERM` cancellation with zero orphan processes or worktrees.

#### Scenario: Baseline comparison runs three fresh processes and detects regression
- **GIVEN** a NextRush application with a saved baseline JSON report matching the current execution mode and runtime
- **WHEN** `nextrush benchmark --baseline base.json` runs after a significant route slowdown
- **THEN** the CLI SHALL execute 3 independent process runs by default, emit a single valid `nextrush.cli.v1` JSON line on `stdout` with `verdict: 'REGRESSION'`, and exit `1`

#### Scenario: Wire loopback mode measures over real loopback TCP sockets
- **GIVEN** a NextRush application entrypoint
- **WHEN** `nextrush benchmark --wire --connections 8 --quick` executes
- **THEN** the child process SHALL bind `127.0.0.1:0`, execute real HTTP requests over loopback, close the server cleanly, and report `executionMode: 'wire-loopback'`

### Requirement: PID-reuse-safe, race-safe Git worktree lifecycle
Git worktrees created for `diff --base` and `benchmark --base` SHALL be stored under a repo-scoped temp registry with atomic manifests (`invocationId`, `pid`, OS `processStartTime`, `repoRoot`, `ref`, `path`), an exclusive `owner.lock`, a repo-level `.janitor.lock`, strict `realpath` boundary validation, corrupt-manifest quarantine (`NR_WORKTREE_CORRUPT_MANIFEST`), and stale-worktree detection in `nextrush doctor --env`.

#### Scenario: Active concurrent invocation is never removed by janitor cleanup
- **GIVEN** two concurrent `nextrush diff --base HEAD` or `nextrush benchmark --base HEAD` invocations running in the same repository
- **WHEN** either invocation runs stale-worktree cleanup
- **THEN** `.janitor.lock` SHALL serialize janitor scans and neither invocation SHALL remove the worktree whose `owner.lock` is active

#### Scenario: PID reuse or corrupt manifest fails safely without deleting foreign paths
- **GIVEN** a manifest whose PID was reused by another process (mismatched `processStartTime`) or whose `path` escapes the repo-scoped temp directory
- **WHEN** the worktree janitor scans manifests
- **THEN** reused-PID stale worktrees inside the registry SHALL be cleaned safely, whereas escaping or corrupt manifests SHALL be quarantined with `NR_WORKTREE_CORRUPT_MANIFEST` without deleting external paths

### Requirement: Atomic temp-file subprocess IPC and strict stdout/stderr separation
Subprocess-backed CLI commands SHALL write structured payloads atomically to a dedicated temporary result file rather than scraping child `stdout`, capture child `stdout`/`stderr` in bounded buffers (`64 KiB`), send progress solely to parent `stderr`, and emit exactly one valid `nextrush.cli.v1` JSON line on parent `stdout` even when a child crashes, times out, or emits noisy logs.

#### Scenario: Child stdout poisoning and crash still produce valid parent CLI JSON
- **GIVEN** an application entrypoint that prints arbitrary multiline Unicode text to `stdout` and then exits with code `1` before writing its IPC result file
- **WHEN** `nextrush benchmark` or a `--runtime` command executes against it
- **THEN** parent `stdout` SHALL contain exactly one valid `nextrush.cli.v1` failure JSON line with code `NR_SUBPROCESS_CRASHED` and bounded diagnostic excerpts

### Requirement: Deterministic live working-tree diff against a Git base
`nextrush diff --base <ref>` SHALL validate `<ref>` via `git rev-parse --verify <ref>^{commit}` (`NR_GIT_INVALID_REF`), load `<ref>` in a temporary worktree, compare it against the live working tree with explicit `workingTree` dirty/untracked/staged/deleted metadata, diff all four split model hashes and route tables, and compare probed GET responses using key-sorted JSON canonicalization, volatile-field normalization, secret redaction, and double-probe non-determinism detection.

#### Scenario: Volatile timestamps and UUIDs do not trigger false diff regressions
- **GIVEN** a GET endpoint returning `{ id: "<random-uuid>", timestamp: "<iso-now>", status: "ok" }` unchanged between `HEAD` and the working tree
- **WHEN** `nextrush diff --base HEAD` executes
- **THEN** the diff report SHALL normalize volatile fields, detect non-deterministic fields via double-probe, and report zero spurious body regressions while explicitly reporting working-tree dirty state

### Requirement: Safe executable snapshot JSONL and bounded batch stdin streaming
`nextrush snapshot --jsonl` SHALL emit strictly read-only executable JSONL probes (excluding mutating starter stubs unless `--include-stubs` is passed) so `nextrush snapshot --probe-get --jsonl | nextrush batch -` runs without manual edits. `nextrush batch -` SHALL accept JSON arrays or JSONL over `stdin`, support CRLF/empty/`#` comment lines, enforce line (`500`) and byte (`1 MiB`) caps, and report 1-based line numbers on syntax errors (`NR_BATCH_JSONL_LINE_INVALID`).

#### Scenario: Snapshot JSONL pipes directly into batch stdin without edits
- **GIVEN** an application with public GET routes and a POST route
- **WHEN** `nextrush snapshot --probe-get --jsonl` output is piped into `nextrush batch -`
- **THEN** only safe read-only probes SHALL be emitted and executed, mutating POST stubs SHALL be omitted by default, and `batch -` SHALL exit `0` with all probes passing

#### Scenario: Malformed JSONL line reports exact line number
- **GIVEN** a JSONL stream whose line 3 contains invalid JSON
- **WHEN** `nextrush batch -` parses the stream
- **THEN** the CLI SHALL exit `1` with error code `NR_BATCH_JSONL_LINE_INVALID` referencing line `3`

### Requirement: Unified multi-stage check receipt with strict failure propagation
`nextrush check` SHALL support `--base <ref>`, `--batch <file|->`, `--bench`, `--strict`, and `--fail-fast`, running all independent enabled stages by default and emitting a `nextrush.receipt.v1` recording stage outcomes, skipped stages with explicit reasons, and benchmark quality/comparability. Failed behavioral stages, unreliable/forced/quick benchmarks, and skipped required stages MUST NOT silently pass as green.

#### Scenario: Unreliable or forced benchmark cannot pass check gate
- **GIVEN** `nextrush check --bench` where the benchmark yields `INSUFFICIENT_DATA`, `quickMode: true`, or `forcedComparison: true`
- **WHEN** the unified receipt is evaluated without explicit override flags
- **THEN** the benchmark stage SHALL fail the check receipt (`ok: false`, exit `1`) while still recording independent doctor and diff stage results

### Requirement: Multi-runtime AX CLI dispatch and machine-actionable next actions
`@nextrush/dev` SHALL support `--runtime node|bun|deno` on `request`, `batch`, and `benchmark` (plus sequential `--runtime all` on `benchmark` with isolated per-runtime environments and `NR_RUNTIME_NOT_FOUND` on missing runtimes), emit additive advisory `next[]` (`CliNextAction` with `argv[]`, `safety`, `idempotent`, `requiresConfirmation`) on CLI envelopes, render aligned `--plain` tables, and display a Quick Start Cheat Sheet in `nextrush --help`.

#### Scenario: Multi-runtime benchmark keeps per-runtime measurements isolated
- **GIVEN** a host with Node and Bun installed
- **WHEN** `nextrush benchmark --runtime all --quick` runs
- **THEN** the CLI SHALL execute Node and Bun sequentially in separate subprocesses and return per-runtime result entries with distinct `environment` blocks rather than merging their metrics into one verdict

#### Scenario: Structured next actions expose argv without shell parsing
- **GIVEN** a `nextrush benchmark --baseline base.json` run that detects a route regression
- **WHEN** the `nextrush.cli.v1` JSON envelope is inspected
- **THEN** `next[]` SHALL contain structured `CliNextAction` objects carrying `id`, `argv[]`, `command`, `safety`, `idempotent`, and `requiresConfirmation` without auto-executing any action

### Requirement: `nextrush diff` uses canonical `StageEffects`, flags dropped request-security gates, and drops dead execution tiers
`@nextrush/dev` SHALL depend directly on `@nextrush/types` (`workspace:*`) and import `StageEffects` from `@nextrush/types` inside `snapshot-diff.ts` instead of maintaining a local copy. `SECURITY_WEAKENED_EFFECTS` MUST include `StageEffects.ENFORCES_REQUEST_SECURITY` so removing `csrf().protect` or `cors()` is flagged as security-weakened, and `TIER_RANK` MUST contain only the three active `ExecutionTier` values (`'route-first-lean'`, `'tier1-direct'`, `'tier1-onion'`).

#### Scenario: Removing `csrf().protect` or `cors()` between snapshots is flagged as `security-weakened`
- **GIVEN** a baseline snapshot where `POST /submit` has `effects` including `StageEffects.ENFORCES_REQUEST_SECURITY | StageEffects.HARDENS_HTTP` and a candidate snapshot where `POST /submit` retains only `StageEffects.HARDENS_HTTP` (e.g., `helmet()` only)
- **WHEN** `diffSnapshotFiles()` compares the two snapshots
- **THEN** the diff reports `ENFORCES_REQUEST_SECURITY` as removed and classifies the route change as `security-weakened`

#### Scenario: `snapshot-diff.ts` carries no duplicate `STAGE_EFFECTS` table or dead tier ranks
- **GIVEN** `@nextrush/dev` is built and checked in a strict workspace install
- **WHEN** `validate:architecture-boundaries` runs and `snapshot-diff.ts` compares execution tiers
- **THEN** `@nextrush/dev/package.json` declares `"@nextrush/types": "workspace:*"` with zero workspace cycles or unused-dep errors, and `TIER_RANK` excludes `'bun-native'` and `'static-template'`
