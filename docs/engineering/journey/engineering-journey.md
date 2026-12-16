# The NextRush Engineering Journey

Frameworks rarely degrade because of one dramatic bug. They degrade one shortcut at a time: an extra allocation left on the hot path, a compatibility alias kept around after everyone forgot why, or a stale comment explaining code that was rewritten three versions ago.

This folder is where we keep an honest record of how NextRush changes from one version to the next. Every meaningful engineering push gets its own numbered entry here, recording what we tore down, what we built, what broke in testing, and what the benchmarks measured on real runtimes. Keeping the log alongside the repository turns sprint history into durable architecture memory we can build on tomorrow and publish cleanly when a cycle wraps up.

---

## Keeping the Codebase Clean as We Build

Right now, across `packages/` (excluding `__tests__`), `cloc` counts **43,272 lines of TypeScript code** against **23,675 lines of TypeScript comments** (**24,816 comment lines** total across non-test package files). That puts comment volume at more than half the line count of the TypeScript code itself. Many of those lines are leftover section banners, play-by-play narration of obvious variable assignments, or stale notes from older architectures.

As we build the next versions on top of `perf/boot-compiled-di-class`, every change follows strict cleanup discipline:

* Drop unused shims, dead flags, and compatibility branches as soon as a contract moves forward. Do not leave dual-path code behind without an explicit contract requirement.
* Delete garbage, stale, and obvious comments whenever modifying a file. Strip section-divider banners, commented-out blocks, line-by-line narration, and outdated claims; keep only brief comments that explain non-obvious invariants, security bounds, JIT/layout decisions, and public API docs ([`AGENTS.md`](../../../AGENTS.md) §5).
* Keep core packages (`@nextrush/runtime`, `@nextrush/router`, `@nextrush/core`, middleware) portable Web-Standard TypeScript (`erasableSyntaxOnly: true` outside decorator packages), and isolate runtime-specific OS and transport work strictly behind adapter boundaries.
* Ship clean outputs through verified gates: monorepo builds, `oxlint`, Node and Bun adapter conformance, V8 inlining bytecode budgets, and `dev-check` bundle limits.

Every future chapter added to `docs/engineering/journey/` should leave the codebase smaller, clearer, and faster than the version before it.

---

## Chapters

| Chapter | Scope | Status |
|---|---|---|
| [01 — Making NextRush Smaller, Faster, and Harder to Break](./01-v4-silicon-to-wire-case-study.md) | `perf/boot-compiled-di-class` (14 commits + Waves 1–4): boot-compiled DI/Class, `WebContextBase`/`NodeContext` consolidation, DOD + Segment Trie router, `DeadlineScheduler` wheel, HTTP/1.1 & H2 hardening, CoDel load shedding, V8 `<= 100 B` gates, `oha` & `dev-check` measurements | Drafted (2026-12-03) |
| [02 — Silicon-to-Wire Hardening: Bit-Packed Paths, Timing Wheels, and the 95 KB Budget](./02-silicon-to-wire-waves-1-3.md) | Waves 1–3 silicon-to-wire audit on `@nextrush/runtime`, `@nextrush/router`, `@nextrush/core`: stride-4 `Int32Array` timing wheel, 256-byte header grammar LUT, bounded XFF walk, `depthMask` trie pruning, Unicode JSON smuggling shield, DoS & 45 s PMU soak verification | Verified (2026-12-03) |
| [03 — Cold Start, Dev Hot-Reload, and POST Wire Throughput](./03-cold-start-dev-reload-and-post-wire.md) | Lazy `Headers` & `@nextrush/stream` loading, in-thread `module.registerHooks` + stat-keyed SWC transform cache + `NODE_COMPILE_CACHE` in `@nextrush/dev`, monomorphic `NodeSettleState` & zero-copy `NodeBodySource` text decode, 95 KB Node bundle gate & cross-adapter parity | Verified (2026-12-03) |
| [04 — Runtime/Adapter Synchronization & Silicon-to-Wire Optimization](./04-runtime-adapters-sync-and-silicon-to-wire.md) | Shared runtime primitives (`graceful-shutdown`, `load-shedder`, `text-decoder`, `wait-until`), Cache Line 0 `WebContextBase`, zero-alloc Bun IP tuple, Edge bitflags, Node `utf8ByteLength`/`_readStream`, `body-parser` `indexOf('\\')` gate, PMU & `dev-check` verification | Verified (2026-12-04) |
| [05 — Tier 1 High-Frequency Middleware & Cross-Runtime L2 Header Batching](./05-tier1-middleware-and-l2-header-batching.md) | 4-wave optimization of `@nextrush/timer`, `@nextrush/request-id`, `@nextrush/cors`, `@nextrush/helmet`, `@nextrush/rate-limit` + `SET_TRUSTED_HEADERS` L2 batching (`NodeContext` flat `writeHead`, `BunContext` `Headers` clone, `DenoContext` tuple pairs), `20s` wire soak (`+59.6%` Node RPS, `+43.9%` Bun RPS), `1,049/1,049` conformance | Verified (2026-12-04) |
| [06 — Pre-GA Cleanup & Tier 4 Middleware / Extensions Optimization](./06-pre-ga-cleanup-and-tier4-optimization.md) | Pre-GA cleanup (`cookies`, `csrf`, `security`, `static`), Tier 4 optimizations (`logger` `-87.8%` Node / `-95.7%` Bun, `events` `-92.0%` Node / `-88.5%` Bun, `template` `-28.8%` Node / `-62.1%` Bun, `health`/`openapi`/`websocket` sync pass-throughs, `express-bridge` `req.cookies`), `100%`-scaled PMU counters, `1,053/1,053` conformance | Verified (2026-12-05) |
| [07 — CLS Storage Engine (`@nextrush/cls`), Core Fastpath, and Class Param Fusion](./07-cls-null-record-slotted-and-cross-package-fusion.md) | Decoupled `@nextrush/di` runtime dep (`-91.88 kB`), `ClsNullRecord` + engine-aware cloning, `{ keys }` slotted mode (`UNSET` sentinel, `emptySlotsTemplate.slice()`, `SlottedScope`), `accessor()`, `current()`, `clsMiddleware.slotted`, `{ skip }`, `createClsDecorator`, core `terminalLast` skip, class single-param fusion & 4-key `validated` bag, `-76.4%` L1I misses & `-21..31%` cross-runtime dispatch | Verified (2026-12-06) |
| [08 — AX-First Platform, Milestone 1: Universal Entry Loader, Always-JSON CLI, and the Checkpoint](./08-ax-first-platform-milestone-1.md) | `feat/ax-first-platform` (`53a56c37..0edcf59c`): `nextrush.cli.v1` / `nextrush.error.v1` envelopes, port-free universal entry loader (functional, `@Module`, registered, factory), stdout-isolated bootstrap, `--plain` outline, `nextrush.project.v1` & `doctor --env`, lockfile-guarded `check`/`diff`, Milestone 1 checkpoint, `RegisteredApplication.application` | Verified (2026-12-10) |
| [09 — AX-First Platform Completion: Waves 7–10, Live OTLP Proof, and the Empirical Agent DX Lab](./09-ax-first-platform-waves-7-to-10.md) | `feat/ax-first-platform` (Waves 7–10 + v3 parity): `validate:ax-errors`, `ax-sandbox` + 5 isolated `.tgz` tarball proofs, 30s live OTLP collector load proof (`256` conn, `22,488 RPS`), 4-runtime conformance (`Node/Bun/Deno/workerd`), 6-scenario × 6-profile Agent DX Lab (`180` runs, `anyNetDrag: false`), full `pnpm verify` + coverage gate | Verified (2026-12-10) |
| [10 — IR Single-Engine Phase 3: Legacy Dispatch Twin Deletion](./10-ir-single-engine-phase3-legacy-deletion.md) | `feat/phase3-legacy-deletion`: executor extracted to `@nextrush/types/executor` (core re-exports verbatim), standalone `Router.routes()`/`match()` unified onto `CompiledMatcher` with `RouterState.version` snapshot invalidation, legacy router executor/dispatch + core pipeline compiler deleted, leaf primitives centralized with per-site error contracts preserved; bundles edge/node shrink, router-leaf +3.9 kB measured, 4-runtime conformance + independent validation/security/contract review | Verified (2026-12-16) |

### Adding the Next Chapter

When starting the next iteration or release cycle, add a numbered file (`02-<topic>.md`, `03-<topic>.md`, ...) inside `docs/engineering/journey/` and link it in the table above with exact commit ranges, measured deltas, bugs caught, and remaining open trade-offs.

### Keep the Habit Alive

Never wrap up a major sprint or release push without recording it here immediately. Draft the chapter while the commits, test failures, and benchmark numbers are still fresh, and update the index above so tomorrow's session starts from written context, not guesswork.
