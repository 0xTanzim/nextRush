# @nextrush/adapter-conformance

Cross-adapter behavioral conformance — asserts identical observable behavior across
the six built-in drivers: Node, Bun, Deno, Edge, serverless, and Next.js. Not published.
**Support tier:** Internal — cross-adapter conformance test harness (may change without a major). See [ADR-0005](../../../docs/adr/package-governance/ADR-0005-package-tiers-sealed-surface-deprecation.md).

## Two layers

1. **Node/vitest suite** (`src/__tests__/`) — runs every adapter's *handler* (the
   runtime-neutral seam) under Node via `describe.each(drivers)`. Fast, runs in the
   normal test suite: `pnpm --filter @nextrush/adapter-conformance test`.
2. **Real-runtime runners** — run the adapters on their *actual* runtimes, not
   simulated under Node. This is what makes "edge-ready" proven rather than asserted
   (openspec `harden-runtime-edge-serverless`, task group 3).

## Encoded capability differences

Some differences are real and permanent, not bugs. Each is a boolean on the driver
contract, and a scenario asserts the **observed** behaviour agrees with the declared
value — so an adapter that changes under the framework fails conformance instead of
silently flipping. The expectation is never an expected-value table kept in the suite.

| Flag | `true` | `false` | Scenario |
| ---- | ------ | ------- | -------- |
| `handlerTimeout504` | handler-level timeout answers 504 | unused today: all six drivers set `true` | #13 |
| `teardownOnShutdown` | extension `destroy()` runs on shutdown | no server lifetime (edge, serverless, Next.js) | #18 |
| `transportAbortFiresSignal` | a transport abort reaches `ctx.signal` | fully-buffered event, timeout-driven cancellation | #15 |
| `rawRequestTarget` | the platform hands the target over un-reshaped | it resolved the target before the framework ran | #28 |
| `honorsCloudflareIp` | `cf-connecting-ip` leads the client-IP precedence | falls through to `x-forwarded-for`/`x-real-ip` | #19 |
| `honorsPostHandlerHeaderWrite` | a header written after the handler still lands (record-and-flush model) | the response is already flushed (early-flush adapter) | #29 |
| `platformEnforcedBodyLimit` | the platform rejects an over-limit body before the handler with a bare 413 (real `Bun.serve` `maxRequestBodySize`) | the framework answers the shaped `BODY_TOO_LARGE` envelope | #11 |
| `supportsQuery` | the driver can carry HTTP QUERY requests | Next.js sets `false` and skips QUERY scenarios | QUERY |
| `platformCountsAsProxyHop` | the platform peer counts as one trusted hop (serverless) | `proxy: 1` reads the forwarded client IP | #19 |

`honorsPostHandlerHeaderWrite` makes the response-flush model visible: every built-in
adapter records the response and flushes it after the middleware chain unwinds, so
post-handler work (the timer's header, a compression step) can still affect it. An
adapter that flushes early declares `false`, and scenario `#29` then asserts the late
header is absent instead of passing silently.

## Real-runtime runners

### Bun (`bun-runner/`) — verified locally, runs in CI

Runs the Bun adapter under real Bun, through a real `Bun.serve()` server hit over
the network (not a bare in-process handler call — Bun's fetch handler receives a
live `server` param that only a real server provides; see the runner's header
comment for the Bun-specific bug this distinction caught). Bun resolves the pnpm
workspace's built dist directly, no import map needed:

```bash
pnpm --filter "@nextrush/adapter-bun..." build
cd packages/adapters/conformance/bun-runner
bun test
```

### Deno (`deno-runner/`) — verified locally

Runs the Deno adapter under real Deno. Build the adapter's dist first (the import
map resolves `@nextrush/*` to built dist), then run:

```bash
pnpm --filter "@nextrush/adapter-deno..." build
cd packages/adapters/conformance/deno-runner
deno task conformance          # deno test --no-check ...
```

Type-checking is done in the Node/tsc build; the Deno run proves runtime behavior,
so it uses `--no-check`.

### workerd (`workerd-runner/`) — runs in CI

Bundles the worker entry (edge adapter + app) with esbuild and loads it into a real
`workerd` isolate via miniflare, then dispatches requests. Requires `miniflare` +
`esbuild`:

This runner is a **versioned capability subset** (ADR-0044 Call 4, Option B), not the
full shared suite: `workerd` runs as a separate isolate reached over HTTP, so the
suite's per-test `configure` closures cannot cross into it (see the runner header for
the full rationale). The subset mirrors the shared scenarios it can express statically
(params, encoded params, duplicate headers, query parsing, body limit, streaming,
error shapes, QUERY); everything else is proven for the edge engine by the simulated
edge driver and the real Bun/Deno socket runners.

The runner executes **25** real `workerd` tests, of which **15 of 93** shared
scenarios are currently mapped in the ledger. The remaining **78** are reported as
`WORKERD_SCENARIO_NOT_EXERCISED`; they remain in the 93-scenario denominator as
explicit capability exclusions rather than passes. This runner is pinned to manifest
hash `fnv1a32:994e6f11`.

```bash
pnpm --filter "@nextrush/adapter-edge..." build
cd packages/adapters/conformance/workerd-runner
node --test conformance.workerd.test.mjs
```

## CI

`.github/workflows/ci.yml` runs all three real-runtime runners in the
`runtime-parity` job on pinned runtime versions (Bun `1.5.0`, Deno `2.9.9`).

## Local reproduction with `act`

Run the CI job locally against the same images (requires Docker + [`act`](https://github.com/nektos/act)):

```bash
act -j runtime-parity
```

Pin runtime versions in the workflow (Bun `1.5.0`, Deno `2.9.9`); bump deliberately,
reproducing with `act` before pushing.

## Serverless target (task group 8)

`serverlessDriver` runs the same request/response assertions through
`createLambdaHandler` (the real Tier-1 handler), converting each `DispatchInit`
into an API Gateway v2 event and normalizing the platform result back. The
serverless adapter reuses the edge execution engine, so it passes parity with
node/bun/deno/edge; two behaviors are encoded as capability flags rather than
skipped:

- `teardownOnShutdown: false` — a serverless invocation has no server lifetime,
  so extension `destroy()` never runs (F-14, same as edge).
- `transportAbortFiresSignal: false` — the platform delivers a fully-buffered
  event, so there is no mid-request transport abort; cancellation is
  timeout-driven (#13), where `ctx.signal` still fires (proven by the driver's
  `timeoutResult()`).

**Real-runtime note (8.3):** the serverless adapter's deployment runtime is
**Node** (AWS Lambda / GCF / Azure Functions are Node runtimes), so its
conformance target runs under Node/vitest — that *is* its real runtime. It is
not an edge/Deno runtime, so running the serverless target under `workerd`/Deno
is not applicable; the Web-standard fetch engine it reuses is separately proven
under real Deno and `workerd` by the `deno-runner/` and `workerd-runner/` suites.
