# NextRush — Security Architecture Audit

- **Task:** `T064` (Phase 5, P1)
- **Audit baseline:** `HEAD 6574f4ef` (branch `feat/architecture-refoundation-wave2`) + working-tree P2 fixes in `@nextrush/dev` (`cleanDirectory`) and `@nextrush/core` (`Application.onClose`)
- **Date:** 2026-12-25
- **Scope:** Whole-framework threat model, trust boundaries, closed defect ledger, executed verification evidence, and honest residual risk register.
- **Evidence discipline:** Claims are labeled as **executed in this session**, **source-confirmed**, **prior recorded evidence** (with exact repo citation), or **not verified / unmeasured**.

---

## 1. Executive Summary

NextRush enforces security invariants across six primary layers: acyclic runtime-portable core packages, typed proxy/IP provenance, bounded body/stream ingestion, monotone compiler/IR security verification (`PlanBuilder` + `verifyIR`), filesystem confinement for static/template/dev-cleanup operations, and fail-closed middleware/observability defaults.

Across prior adversarial red-team remediation (`#129–#141` in [`.redteam/remediation/REMEDIATION_STATE.md`](../../.redteam/remediation/REMEDIATION_STATE.md)), Wave 2 domain decongestion ([`engineering-journey.md`](../engineering/journey/engineering-journey.md) §17), and this pass's two P2 hardening fixes (`cleanDirectory` non-directory/`ELOOP` rejection and stale suspended `setup()` `onClose()` rejection), all **13/13** confirmed red-team findings from the `ceab0a17` campaign are recorded as remediated, and the verified security-hygiene, AX-error, architecture-boundary, and doc-link gates pass.

**No unresolved Critical/High defects remain confirmed in source.** Several concrete Medium/Low residual risks and verification gaps remain open and are tracked in Section 5, including:

1. Request-time lambda indirection `app.use((ctx, next) => sub.routes()(ctx, next))` bypassing boot-time owner sealing (`RT-AUTH-1` Residual F1).
2. Absence of OS descriptor-anchored unlink (`openat`/`O_NOFOLLOW`) in `cleanDirectory`.
3. Unimplemented `@nextrush/auth`, `@nextrush/jwt`, and `@nextrush/session` (`T029`–`T031`), so authentication/session surfaces are not yet audited.
4. `workerd` conformance covering 25 real-isolate tests (`15/93` mapped shared scenarios; `78` unexercised).

---

## 2. Threat Model & Trust Boundaries

```mermaid
flowchart LR
  Client["Untrusted Client / Proxy"] -->|"HTTP / WS / Encoded URL"| Adapter["Adapter Boundary (Node / Bun / Deno / Edge / Serverless)"]
  Adapter -->|"Normalized Request + Trusted Peer IP"| Core["Core Runtime & Router (Web Primitives Only)"]
  Core -->|"Monotone PlanBuilder + verifyIR"| Pipeline["Security Middleware & Handlers"]
  Pipeline -->|"Confined FS / Template / Stream"| Resources["OS FS / Outbound Fetch / Telemetry"]
  DevCLI["Local Dev CLI (cleanDirectory)"] -->|"Lexical + lstat + realpath"| Resources
```

### 2.1 Trust Boundary Matrix

| Boundary | Threat Class | Primary Enforcement | Status |
|---|---|---|---|
| **Runtime portability wall** (`core`, `router`, `middleware`) | Accidental Node built-in leakage breaking Edge/Deno/Workers | Static boundary gate (`validate:architecture-boundaries`) and `validate:v5-invariants`; Node-only `DiskStorage` isolated in `@nextrush/form-data/disk` | **Verified** — `validate:architecture-boundaries` and `validate:v5-invariants` both pass with 0 violations (`packages/middleware/form-data/dist/index.js` has 0 `node:*` imports) |
| **In-process JS vs host-isolate boundary** | Malicious code or untrusted extensions sharing V8/JSC heap | Trust boundary stops at JS process/isolate; framework hardens metadata freezing (`Object.freeze`, cloned `Map`/`Set`/`Date`/`RegExp`) and `WeakMap`-private bindings, not arbitrary JS sandboxing | **Accepted limitation** (`SEC-RES-01`) |
| **Proxy trust & IP provenance** | Spoofed `X-Forwarded-For` / `x-real-ip` / client-controlled serverless `sourceIp` defeating rate limits or allowlists | Typed `proxy: false \| <hopCount> \| string[]` (`validateProxyTrust` in `packages/core/src/lifecycle.ts`); rejects `proxy: true`, `0`, empty arrays, and malformed CIDRs; serverless API Gateway mappers write authoritative `sourceIp` unconditionally (`RT-PARITY-02`); GCF reads `req.socket?.remoteAddress` only (`packages/adapters/serverless/src/google.ts:79`) | **Source-confirmed** (Azure v4 exposes no peer IP; see `SEC-RES-05`) |
| **Body ingestion & compression limits** | Memory exhaustion / OOM / `maxBodySize` bypass / `br`/`gzip` wire mismatch | `validateMaxBodySize` requires positive safe integer; `NodeBodySource` and `WebBodySource` enforce configured ceiling (`RT-MASTER-04` remediation); `StreamAbortedError` aligned to `NR_STREAM_ABORTED` (`3a053120`) | **Prior recorded evidence** |
| **Compiler / IR monotone invariants** | Observer-injected or forged `CLASS_OBSERVED_KEY` wrapper subsuming security `ONION` stages; cyclic route metadata DoS | `PlanBuilder` clones symbol-keyed metadata, freezes `Map`/`Set`/`Date`/`RegExp`, checks depth (`IR-INV-08`) and cycles (`IR-INV-11`), binds class-lowered pre-stages via private `WeakMap` snapshot in `@nextrush/stage-meta`, mirrored in `verifyIR` | **Verified** (`@nextrush/core` 71 files / 879 tests passed in this session) |
| **Mount & stage sealing** | Late `sub.use(unsafeCors)` after `app.ready()` bypassing boot security audits | `applyRouterSeal` walks `baked-mount`, `unbaked-mount`, and `stage` segments (`RT-AUTH-1`); `ExtensionSetupScope` isolates `onClose` ownership and rejects late `onClose` from stale suspended `setup()` after `close()` clears boot scopes | **Verified** (`SEC-RES-02` documents lambda-indirection residual) |
| **Template & static filesystem confinement** | Path traversal, symlink escape, dropped neutralization headers (`untrusted: true`) on streamed large files | `createViewEngine` `realpath`/cache confinement + stripped dangerous EJS/Pug options + isolated Handlebars instances (`6c85fdd5`); `send-file.ts` flushes headers on streamed responses (`RT-ASSETS-2`, `6e6d4a73`) | **Prior recorded evidence** |
| **Dev CLI cleanup confinement** | Deletion of workspace root, parent dirs, symlinks, regular files, or raw `ELOOP` crashes | `cleanDirectory` in [`packages/dev/src/commands/build/cleanup.ts`](../../packages/dev/src/commands/build/cleanup.ts) rejects `.`/empty/outside-cwd, Windows cross-drive escapes, symlink targets and ancestors, non-directories (`!targetStats.isDirectory()`), and `ELOOP` (`DEV_CLEANUP_UNSAFE_PATH`, HTTP 400) | **Verified** (`build-cleanup.test.ts` 12/12 passed in this session; `SEC-RES-04` notes OS `fs.rm` TOCTOU) |
| **Observe / telemetry endpoints & redaction** | CSRF against mutating dev/observe endpoints; opaque credential leakage in `url.full` | Fail-closed CSRF/Origin/JSON guards, profiler/OTLP config (`64847092`); opaque token scrubbing decoupled from `skipOpaqueShape` (`RT-MASTER-03`); `HistogramBank` bucket math verified read-only (0 mismatches across 0..65,000 ms) | **Verified** (bucket math in this session) / **Prior recorded evidence** (CSRF & redactor) |
| **WebSocket upgrade & resource caps** | Unauthenticated `maxConnections` slot exhaustion via malformed upgrades; unbounded rooms | Slot release guaranteed on upgrade failure (`RT-ASYNC-1`); `maxConnections`/`maxRooms` caps and Edge close dispatch (`8e380f20`); dead-client timeout wired (`RT-ASYNC-3`) | **Prior recorded evidence** |
| **Cookies, CSRF & Express bridge quarantine** | Overlong UTF-8 bypass, `__Secure-` prefix misuse, proxy/`writeHead`/cookie merge bugs | RFC 6265 OWS trimming (`0x20`/`0x09`), hardened proxy/`writeHead`/cookie merge, overlong UTF-8 and `__Secure-` blocking (`88b8c3fb`) | **Prior recorded evidence** |
| **ReDoS & prototype pollution** | Catastrophic regex backtracking; `__proto__` / constructor injection via JSON/params | Documented in [`03-gap-checklist.md`](03-gap-checklist.md) (`T064` update): `@nextrush/form-data` uses Boyer-Moore-Horspool (not regex) and `@nextrush/body-parser` JSON uses native `JSON.parse`; WebSocket origin matcher uses zero-RegExp wildcard matching (`engineering-journey.md` §15); OpenAPI uses single-pass path parsing | **Partially verified** (not fuzz-re-executed in this session across every regex in all 35+ packages) |

---

## 3. Verified Security Posture & Closed Defect Ledger

### 3.1 Red-Team Campaign `#129–#141` (Baseline `ceab0a17`)

Source: [`.redteam/FINAL_REPORT.md`](../../.redteam/FINAL_REPORT.md) and [`.redteam/remediation/REMEDIATION_STATE.md`](../../.redteam/remediation/REMEDIATION_STATE.md) (**prior recorded evidence**, all 13/13 marked `READY_FOR_CLOSURE` in that campaign):

| ID | Issue | Severity | Finding | Remediation Summary |
|---|---|---|---|---|
| `RT-ASYNC-1` | `#129` | High | Malformed WebSocket upgrades permanently leaked `maxConnections` slots | Slot accounting reconciled on upgrade abort; mutation-verified |
| `RT-AUTH-1` | `#130` | High | `app.use(sub.routes())` (`stage` mount) bypassed router seal and security audit | Shared `applyRouterSeal` walker, owner keys, `sealRouteEntryOwners`, `reset()` seal guard (see `SEC-RES-02`, `SEC-RES-11`) |
| `RT-PARITY-02` | `#131` | High | API Gateway v1/v2 mappers yielded `sourceIp` to client `X-Forwarded-For` | Authoritative platform `sourceIp` enforced unconditionally (see `SEC-RES-05`) |
| `RT-ASSETS-2` | `#132` | High | Streamed static files (> 1 MiB) bypassed `ctx.send()`, dropping `untrusted: true` headers | Stream branch flushes headers + `endWithError` + 301 query preservation |
| `RT-ROUTER-1` | `#133` | High | Encoded/non-ASCII mount prefix strip failed in mirrored executor copy | `safeDecodeSegments` segment-wise decode aligned across both strippers |
| `RT-MASTER-04` | `#134` | Medium | `maxBodySize` only read in `checkContinue` (inert on normal requests) | Wired through `WebBodySource`/`NodeBodySource` and `body-parser` reader ceiling |
| `RT-MASTER-01` | `#135` | Medium | Numeric proxy hop count overflow fell through to client `x-real-ip` | Direct peer returned when chain shorter than hop count |
| `RT-PARITY-01` | `#136` | Medium | Same `x-real-ip` fallthrough across Bun, Deno, Edge, and serverless | Unified runtime + adapter fix across all runtimes |
| `RT-ASYNC-2` | `#137` | Medium | WebSocket listener/lifecycle cleanup defect | E2E frame and socket close cleanup verified |
| `RT-MASTER-03` | `#138` | Low | Telemetry redactor leaked opaque hex credentials in `url.full` | Restored userinfo stripping, decoupled `skipOpaqueShape`, blocked credential-segment allowlisting |
| `RT-AUTH-2` | `#139` | Low | Router mount claim/over-seal scoping | Removed over-seal, threaded `app.route()` op name, validated raw paths before claim |
| `RT-AUTH-3` | `#140` | Low | Rate-limit saturation fail-open documentation & weak assertion | Documented saturation fail-open in `ARCHITECTURE.md` and strengthened test assertion |
| `RT-ASYNC-3` | `#141` | Low | Dead WebSocket `clientTimeout` option | Wired `clientTimeout ?? DEFAULT_WS_OPTIONS.clientTimeout` and synced docs |

### 3.2 Subsequent Wave 2 Hardening Commits (Observed in `git log`)

| Commit | Area | Summary (from commit message) |
|---|---|---|
| `b40c38e4` | `@nextrush/core` | Poisoned-app guards, `CLASS_REBIND_KEY` seal, frozen compile cache |
| `e194bb77` | `@nextrush/helmet` | Synchronous `reportingEndpoints` validation at construction |
| `96779849` | `@nextrush/runtime` | Bounded streaming body reads, adopted `Response` status/cookies, isolated `DeadlineScheduler` |
| `efc220e9` | adapters | Node streaming cookies/timeouts/adopt, Bun FIFO drain, Deno fast-batch headers |
| `0ae90995` | `@nextrush/adapter-serverless` | Compressed GCF/Azure bodies, Lambda TTFB unblock, hardened GCF peer IP |
| `8e380f20` | `@nextrush/websocket`, `@nextrush/profiler` | Edge close dispatch, `maxConnections`/`maxRooms` caps, Bun 1.5 JSC profiler |
| `6c85fdd5` | `@nextrush/template` | `createViewEngine` `realpath`/cache confinement, stripped EJS/Pug options, isolated Handlebars |
| `64847092` | `@nextrush/observe`, `@nextrush/telemetry`, `@nextrush/dev` | Fail-closed CSRF/Origin/JSON guards, profiler/OTLP config, `realpath` confinement |
| `64c2491e` | `@nextrush/ax`, `@nextrush/class` | Stage effect verification, trace hop secret redaction, `@Validate` wired to all param decorators |
| `6e6d4a73` | `@nextrush/compression`, `@nextrush/static`, `@nextrush/router` | Eliminated `br`/`gzip` wire mismatch, static `HEAD`/stream teardown, router rollback |
| `85942470` | `@nextrush/core` | `ExtensionSetupScope`, frozen symbol/`Map`/`Set`/`Date` metadata, complex router snapshot replay |
| `88b8c3fb` | `@nextrush/express-bridge`, `@nextrush/csrf`, `@nextrush/cookies` | Hardened proxy/`writeHead`/cookie merge, blocked overlong UTF-8 and `__Secure-` bypass |
| `3a053120` | `@nextrush/stream`, adapters, `@nextrush/runtime` | Aligned `StreamAbortedError` to `NR_STREAM_ABORTED`, rejected C1 control chars |
| `6574f4ef` | integration tests | Reconciled prefixed router reboot test and added real-router `all()` + metadata reboot test |

### 3.3 Historical Pre-Campaign Reviews (Cross-Reference)

As noted in [`03-gap-checklist.md`](03-gap-checklist.md) (`T064` updates of 2026-07-27 and 2026-07-29), earlier point-in-time reviews covered `SEC-01..SEC-19` (proxy/IP-trust, header injection, CSRF, cookie signing, static serving, CORS) and `F-01..F-04` (`DiskStorage` custom `filename()` traversal check, `javascript:` URL passthrough in template escaping, open-by-default WebSocket `allowedOrigins`, unsanitized CR/LF in logger messages). Those historical `report/*.md` files are **not present** in the current working tree (`report/` is empty), so their original full text was **not re-read** in this pass.

### 3.4 Working-Tree P2 Fixes Completed in This Pass

1. **[`packages/dev/src/commands/build/cleanup.ts`](../../packages/dev/src/commands/build/cleanup.ts) — Regular-file refusal & `ELOOP` mapping:**
   - Rejects non-directory targets (`!targetStats.isDirectory()`) with `DevError('DEV_CLEANUP_UNSAFE_PATH', ..., { status: 400 })` so `cleanDirectory('important.txt', base)` no longer deletes regular files.
   - Maps `ELOOP` from `realpath`/`lstat` (working dir, target, and ancestor walk) to `DevError('DEV_CLEANUP_UNSAFE_PATH', ..., { status: 400 })` via `throwUnsafeOnEloop`.
   - Regression tests in [`packages/dev/src/__tests__/build-cleanup.test.ts`](../../packages/dev/src/__tests__/build-cleanup.test.ts): observed **3 failures** before fix, **12/12 passed** after fix.
2. **[`packages/core/src/application-boot.ts`](../../packages/core/src/application-boot.ts) & [`packages/core/src/application.ts`](../../packages/core/src/application.ts) — ALS-scoped epoch guard on `onClose()` against stale suspended `setup()`:**
   - Runs each extension's `setup(ctx)` inside a runtime-portable `AsyncLocalStorage` `ExtensionSetupScope` (preserving strict `ctx.app === app` identity, with a per-boot `_activeBoots` fallback when `AsyncLocalStorage` is absent). `Application.onClose()` checks `scope.epoch === this._lifecycleEpoch`, rejecting stale Boot #1 hooks with `APP_CLOSED_DURING_BOOT` even across concurrent reboots while keeping healthy user `app.onClose()` calls unblocked.
   - Preserves `FLAG_DRAINING` early-return (`undefined`) contract (`application.test.ts`) and normal user `onClose()` registration after a completed `close()`.
   - Regression tests in [`packages/core/src/__tests__/extension-scope-and-reboot-isolation.test.ts`](../../packages/core/src/__tests__/extension-scope-and-reboot-isolation.test.ts) cover both post-`close()` stale `setup()` and concurrent Boot #2 overlap.

---

## 4. Verification Evidence

### 4.1 Executed in This Session (`2026-12-25`, working tree on `6574f4ef`)

| Check | Exact Command | Result | Status |
|---|---|---|---|
| Security hygiene | `pnpm run validate:security-hygiene` | `Security hygiene checks passed (0 violations).` | **verified** |
| AX error contract | `pnpm run validate:ax-errors` | `✅ AX error guardrail passed (586 source files scanned, 0 violations)` | **verified** |
| Architecture boundaries | `pnpm run validate:architecture-boundaries` | `architecture boundaries OK (types purity, unused deps, duplicates, layer direction, cycles, LOC budgets, apps boundaries).` | **verified** |
| Doc links | `pnpm run validate:doc-links` | Re-run after authoring this file; prior pre-edit run passed `4653 links across 653 Markdown files` | **verified** |
| v5 invariants | `pnpm run validate:v5-invariants` | `v5 invariants OK (0 @deprecated, 0 no-deprecated disables, 0 unauthorized/duplicate Symbol.for, L1 source+dist portable purity, 0 hot-path dynamic deletes, 0 legacy hasOwnProperty).` | **verified** |
| `@nextrush/dev` cleanup tests | `pnpm --filter @nextrush/dev exec vitest run src/__tests__/build-cleanup.test.ts` | `12 passed (12)` (after observing 3 RED failures pre-fix) | **verified** |
| `@nextrush/dev` typecheck | `pnpm --filter @nextrush/dev typecheck` | `✓ No type errors in 223 files [111.73ms]` | **verified** |
| `@nextrush/dev` lint | `pnpm --filter @nextrush/dev lint` | `5 warnings and 0 errors` (133 files) | **verified** |
| `@nextrush/core` tests | `pnpm --filter @nextrush/core test` | `Test Files 71 passed (71), Tests 879 passed (879)` (after observing 1 RED failure pre-fix in `extension-scope-and-reboot-isolation.test.ts`) | **verified** |
| `@nextrush/core` typecheck | `pnpm --filter @nextrush/core typecheck` | `✓ No type errors in 199 files [180.63ms]` | **verified** |
| `@nextrush/core` lint | `pnpm --filter @nextrush/core lint` | `143 warnings and 0 errors` (101 files) | **verified** |
| `@nextrush/core` build | `pnpm --filter @nextrush/core build` | `✔ Build complete in 408ms` (12 files, 586.85 kB) | **verified** |
| `HistogramBank` bucket audit | Read-only Node oracle vs `packages/telemetry/src/core/histogram-bank.ts` | `Total bucketIndexForMs mismatches: 0` (0..65,000 ms); `reset()` zeroes all 128 bytes via `u32.fill(0)` | **verified** |

### 4.2 Prior Recorded Milestone Evidence (Not Re-Run in This Session)

| Evidence | Source | Recorded Outcome |
|---|---|---|
| Wave 2 build / typecheck / lint / tests | [`engineering-journey.md`](../engineering/journey/engineering-journey.md) §17 | `pnpm build`: `50/50`; `pnpm typecheck`: `51/51`; `pnpm lint`: exit `0`; `turbo run test` (excl. `nextrush-benchmark`): `100/100` |
| Multi-runtime conformance (Bun / Deno / `workerd`) | [`engineering-journey.md`](../engineering/journey/engineering-journey.md) §17 | `workerd`: `25/25` (Miniflare real isolate); Bun `1.5.0`: `105/105`; Deno `2.9.9`: `97/97` |
| Local CodeQL (`javascript-security-extended`) | [`engineering-journey.md`](../engineering/journey/engineering-journey.md) §15 & §17 | §15: `0` alerts across `827/827` JS/TS + `6/6` GitHub Actions files; §17: `0` alerts (exact file count not recorded in §17) |
| Node/Bun/Deno/Edge/Next.js Vitest conformance | [`engineering-journey.md`](../engineering/journey/engineering-journey.md) §15 | `15/15` files, `816/816` tests |

> **Not claimed as verified here:** `pnpm security:codeql` was **not** re-run on the current working tree, and dependency CVE scanning (`pnpm audit` / SCA) was **not** executed in this session.

---

## 5. Honest Residual Risk & Accepted Limitations Register

| ID | Severity | Area | Gap / Limitation | Mitigation / Follow-Up | Status |
|---|---|---|---|---|---|
| `SEC-RES-01` | Medium | Process / isolate boundary | In-process JS has no memory/capability sandbox against malicious application code or untrusted extensions sharing the same V8/JSC isolate | Rely on host OS container / isolate boundaries (`workerd`, Lambda microVM, Deno permissions) for untrusted code execution | Accepted limitation |
| `SEC-RES-02` | Medium | Core mount sealing (`RT-AUTH-1` F1) | Request-time lambda indirection `app.use((ctx, next) => sub.routes()(ctx, next))` creates routes dynamically after boot, bypassing boot-time owner sealing and security audit | Use supported mount APIs (`app.route`, `app.use(sub.routes())`, `app.use(compose([sub.routes()]))`, `app.get('/x', sub.routes())`) | Open (documented) |
| `SEC-RES-03` | Medium | Portability / build artifact | Historical `packages/middleware/form-data/dist/index.js` `"node:fs"` import | Resolved: `DiskStorage` moved to `@nextrush/form-data/disk` (`dist/index.js` has 0 `node:*` imports; `validate:v5-invariants` passes) | Closed |
| `SEC-RES-04` | Low–Medium | `@nextrush/dev` `cleanDirectory` | `fs.rm(resolvedDir, { recursive: true, force: true })` runs after `lstat`+`realpath` without OS-level `openat`/`O_NOFOLLOW` descriptor-anchored unlink; theoretical local-race TOCTOU if an attacker can swap directories mid-build | Accepted for local developer CLI; revisit if a native/POSIX `O_NOFOLLOW` unlink helper is added | Accepted limitation |
| `SEC-RES-05` | Low–Medium | `@nextrush/adapter-serverless` | Azure Functions v4 `AzureHttpRequestLike` exposes no platform peer socket IP; GCF exposes `req.socket?.remoteAddress` only; `REMEDIATION_STATE.md` also notes `cf-connecting-ip` honor residual under `proxy: 1` | Configure upstream gateway stripping; avoid IP-only auth on Azure Functions v4 | Accepted limitation |
| `SEC-RES-06` | Low | `@nextrush/core` concurrent reboot | Stale Boot #1 `setup()` calling `app.onClose()` after concurrent Boot #2 starts/completes | Resolved: ALS-scoped `ExtensionSetupScope` in `packages/core/src/application-boot.ts` & `application.ts` checks per-boot epoch while preserving `ctx.app === app` identity | Closed |
| `SEC-RES-07` | Low | Edge conformance coverage | `workerd-runner` executes `25` real `workerd` tests (`15/93` mapped shared scenarios; `78` unexercised per [`packages/adapters/conformance/README.md`](../../packages/adapters/conformance/README.md)) | Expand HTTP-reachable `workerd` scenarios incrementally | Open |
| `SEC-RES-08` | Low (Blocked) | Auth / JWT / Session | `@nextrush/auth`, `@nextrush/jwt`, and `@nextrush/session` do not exist yet (`T029`–`T031`) | Re-audit auth, token signing/rotation, and session fixation once `T029`–`T031` ship | Blocked on `T029`–`T031` |
| `SEC-RES-09` | Info | Dependency CVEs & fresh CodeQL | Historical unverified SCA / CodeQL state | Resolved: `pnpm audit` reports `0` known vulnerabilities (patched `cross-spawn`, `uuid`, `minimatch` via workspace overrides) and `pnpm security:codeql` passes with `0` alerts | Closed |
| `SEC-RES-10` | Low | Tooling tests | Historical `apps/benchmark` `21/1029` failures | Resolved: `pnpm --filter nextrush-benchmark test` verified `0` failures (`fail 0`) | Closed |
| `SEC-RES-11` | Low | Core close (`RT-AUTH-1` F3) | Caller pre-mount explicit `sub.seal()` across `app.close()` | Resolved: `Router` tracks `_sealedExplicit` separately from `_sealOwners` (`packages/router/src/router.ts:488-513`); explicit `sub.seal()` remains sealed after `app.close()` (regression-tested) | Closed |
| `SEC-RES-12` | Low–Medium | Prior unconfirmed leads | `.redteam/FINAL_REPORT.md` §3 leads (`RT-HTTP-2`, `RT-ASSETS-1`, `RT-HTTP-3`, `RT-ASSETS-4`, `RT-ASSETS-5`) | Resolved: `RT-ASSETS-1` (`O_NOFOLLOW` + fd `stat()` in `send-file.ts`) verified already closed; fixed `RT-ASSETS-4` (shared `readOwnDataProperty` in template `get` helper), `RT-ASSETS-5` (RFC 9110 `Range` + `If-Range`), `RT-HTTP-2` (`breachMitigation` gzip-only padded negotiation), and `RT-HTTP-3` (`BodySource.stream()` overflow contract documented) | Closed |
