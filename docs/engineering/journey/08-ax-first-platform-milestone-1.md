# 08 — AX-First Platform, Milestone 1: Universal Entry Loader, Always-JSON CLI, and the Checkpoint

**Branch:** `feat/ax-first-platform`  
**Scope:** `@nextrush/dev`, `@nextrush/class`, `@nextrush/core/ax`, `nextrush/ax`, `openspec/changes/ax-first-platform/`, `docs/engineering/journey/`  
**Range:** `53a56c37..0edcf59c` (32 commits)  
**Date:** 2026-12-10

---

## Why This Work Mattered

Agents interact with NextRush through the CLI, and the CLI was built for humans. It printed prose, let application code write to stdout, and needed a running port to answer simple questions such as "what routes exist?". That fails agents in three concrete ways: output cannot be parsed reliably, a stray `console.log` corrupts the result, and `serve(app, { port })` at the top level of an entry binds a real port during inspection.

Milestone 1 makes the CLI a machine contract. Every command answers with one JSON envelope on stdout, the entry loader never binds a port, and the CLI reports drift between the code and the lockfile as structured failures with a one-shot fix.

---

## What Changed

1. **Envelopes and errors.** Commands emit `nextrush.cli.v1` (`schema`, `ok`, `command`, `data` or `error`). Failures use a `nextrush.error.v1` object (`code`, `message`, `status`, `fix`, `details`). Projections are `nextrush.model.v1`, traces `nextrush.trace.v1`, and gates `nextrush.receipt.v1`.
2. **Port-free loading.** `serve()` and `listen()` in the Node, Bun, and Deno adapters hand the app to a capture slot (`Symbol.for('nextrush.ax.capture')`) and never listen. The `nextrush` meta-package re-exports those entry points.
3. **Universal entry loader (`packages/dev/src/commands/ax-target.ts`).** Four export styles resolve to one Core Application:
   - a functional `app` export,
   - a `@Module` class, bootstrapped through `registerModuleAsync`,
   - a registered-module export, which carries its original application as the new `RegisteredApplication.application` field,
   - a zero-arg factory, sync or async.

   Every target is disposed after the command runs. Bootstrap logs and shutdown errors go to captured logs or stderr, never raw stdout.
4. **`--plain` opt-out (`packages/dev/src/output/plain-text.ts`).** Plain output renders a key-value outline from the same data object. JSON is the default for every terminal, including PTY sessions.
5. **Project scanner and `doctor --env`.** `nextrush.project.v1` covers ESM/CJS, engine alignment, duplicate `@nextrush/core` copies, lockfile state, and parameter-decorator alignment (`TS1206`, with a bounded scan of at most 2,000 files and depth 8).
6. **Gates.** `diff --base <ref>` and `check` fail with `NR_LOCKFILE_DIVERGED` and `NR_CHECK_FAILED` when the lockfile drifts from the base.
7. **Commands.** `tree`, `routes`, `middleware`, `inspect`, `doctor`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `check`, `docs`, `search`, `schema`, `agent-init`. These are projected from the Core AX engine, not reimplemented.

### RegisteredApplication Decision

The first design dropped registered-module exports to inspect-only, because `RegisteredApplication` exposed the graph and container but not the application. The chosen fix keeps the original Core Application on the registration object. The loader reads `entry.application`. The loader does not build a second projector from `graph`, `container`, or `compiled`, which describe module state but cannot replace the application that `tree`, `routes`, and `request` need.

Type names follow the repository (`AppLike`, `ApplicationGraph`, `CompiledContainer`), not the placeholder names in the design sketch.

---

## Verification

| Check | Command or method | Result |
| --- | --- | --- |
| `@nextrush/dev` suite | `npx vitest run` in `packages/dev` | 432/432 (49 files) |
| `@nextrush/class` suite | `npx vitest run` in `packages/class` | 89/89 (13 files) |
| Type checks | `tsc --noEmit` in `packages/class` and `packages/dev` | clean |
| Lint | `oxlint` on the files changed in the final change set | 0 findings |
| Bundle gate | `pnpm validate:bundle-size` | passed (node-root 121.8 kB min / 41.2 kB gzip) |
| Node dev benchmark | `pnpm bench:dev:node` | PASS 24, WARN 2, FAIL 0 |
| Bun dev benchmark | `pnpm bench:dev:bun` | PASS 28, WARN 2, FAIL 0 |
| Spec (a): PTY `request /users --trace` | pty harness on the spec fixture | one valid `nextrush.cli.v1` line, logs captured |
| Spec (b): `inspect` / `routes` on `serve(app, { port: 8080 })` | real bin | exit 0 in about 0.15 s, empty stderr, port 8080 refused |
| Spec (c): duplicate `@nextrush/core` | `doctor --env` | exit 1, `NR_PROJECT_DUPLICATE_PACKAGE`, remediation |
| Spec (c): lockfile divergence | `diff --base HEAD`, `check` | exit 1, `NR_LOCKFILE_DIVERGED` / `NR_CHECK_FAILED` |

The WARN lines are host CPU-governor warnings (`powersave` with Turbo Boost active), which the benchmark reports as variance risk and does not count as failures.

### Bugs Caught by the Tests

- A `batch` steps file given as an absolute path was consumed as a request path. The `PATH_PATTERN` classifier fixed it.
- Module bootstrap and shutdown `console.log` calls leaked into stdout, invisible to in-process tests and visible only through the built bin. A `console.log` spy test now fails if it recurs.
- Shutdown errors were silently dropped. They now reach stderr, with a RED test proven to fail when forwarding is disabled.

---

## Known Gaps

- **Trace execution-order hops.** Core `trace()` still returns `hops: []` (`packages/core/src/ax/runtime.ts`). Logs are captured, but the middleware-to-handler order is not yet reported. This belongs to Wave 5 and is open.
- **`--help` text.** `--help` prints a plain-text usage block on every command. The always-JSON contract covers data output, not usage text. This is a deliberate choice that needs a maintainer decision.
- **`doctor --env` command label.** Its envelope `command` is `doctor --env`, while other commands use bare names. Tests assert the current label.
- **Module inspect loads twice.** `inspect` on a `@Module` entry loads it once for resolution and again for the legacy payload.
- **Checkpoint proxy.** The Milestone 1 checkpoint (Task 7.2) is a deterministic surface proxy, not agent runs. The "bare 9/9" result reflects a bare profile reading repository docs that contain the answers, so it does not prove the docs help. Task 11.1 covers the agent lift.
- **PTY evidence is ad hoc.** The PTY harness is a local script, not CI. It needs `required_permissions: ["all"]` in this sandbox.
- **Decorator scan is regex-based.** It can match comments or strings. It is bounded, and it reports truncation.

---

## Commits

- Wave 0–5 foundations: `53a56c37` through `ae76dd76`.
- CLI contract and loader: `bf36ec81`, `41e01eac`, `1b924ee0`, `eacd8bd4`, `e8dbecb1`, `24937daa`.
- Checkpoint: `fcc883bb`, `6e1703ff`.
- Wave 6 hardening: `94c5db10`, `82767e68`, `27bca1e5`, `8073888e`, `e6f55486`.
- RegisteredApplication: `59ccaea1` (`@nextrush/class`), `0edcf59c` (`@nextrush/dev`).

Nothing was pushed.
