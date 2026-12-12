# Proposal

## Why

The 2026-12-12 two-machine AWS benchmark (Bun run `nb-bun-202612120156`, Node run `nb-node-202612120302`, both `c8i.xlarge` = 4 vCPUs) produced a Bun report the harness itself flagged **NOT publishable**: the load generator exceeded 70% CPU in 192 runs. Investigation showed this is a harness methodology defect, not a result: two-machine cloud runs reuse the single-host pinning split (`allocateDisjointPins`), so the client VM pinned wrk to **1 core / 1 thread** and the server VM to **1 physical core (cores 1,3)** — the other physical core sat idle on both machines. At 150–200k rps the single wrk thread saturates, framework differences compress, and the whole profile is poisoned by cells that measured the client instead of the server. The Node run escaped only because its rates were lower.

This matters now because those numbers are headed for public claims. A publishable harness must measure servers, not its own load generator, and must not let saturated cells silently shape rankings.

## What Changes

- Two-machine cloud runs pin server and client **independently on their own VMs**: server process on all-but-OS-reserved cores of the server VM; load generator on all-but-one cores of the client VM with thread count matching pinned CPUs. Single-host disjoint splitting remains only for same-machine runs.
- Publishability becomes **per-cell**: client-saturated runs are excluded from scoring (with counts disclosed in the report) instead of failing the whole profile; a run is publishable only when every scored cell retains at least one unsaturated run.
- Remove misleading report surface: wrk cells no longer render always-N/A p95/p99.9 columns in main tables (percentiles come from oha cells, which actually measure them).
- Scale with larger machines: publishable-profile load-generator threads scale with pinned client CPUs instead of a hard cap of 4, so 8/32/60-core clients are not artificially bottlenecked by profile constants.
- Remove the `k6` load driver (opt-in only, never a CI/default tool; wrk closed-loop and oha open-loop cover both load models) and every reference to it, including the driver list in the socket-timeout requirement.
- Rewrite stale benchmark documentation that would mislead future runs or AI agents: tool inventory (absent `0x`, broken flame prebuild on Node 26, current versions), cloud runbook warmup claims, guide/readme pinning descriptions, and the 2026-12-12 cloud state note.
- Remove remaining dead benchmark code proven unreachable after the pinning rework, each removal justified by usage audit.
- Harden load drivers: wrk gets the same socket timeout oha has, oha timeout classification stops relying on a single message substring, and the oha request-count fallback no longer misreads duration as count.
- Strengthen publishability criteria: performance governor required, client host steal bounded, publishable warmup/duration floors raised to steady-state values (profiles adjusted to match).
- Make the raw hello-world baseline minimal (prebuilt response, no per-request header-object construction) so above-baseline ratios stop appearing; until then, above-baseline cells stay flagged and excluded from headline claims.
- Remove dead pinning paths that only existed to serve the single-host split inside two-machine mode, after usage audit proves them unreachable in that mode.

No framework runtime behavior changes. No public API changes. This is benchmark-harness methodology only.

## Capabilities

### New Capabilities

None. Benchmark methodology and publishability already belong to the existing `performance-gate` capability; no new durable responsibility is introduced.

### Modified Capabilities

- `performance-gate`: two-machine runs must pin each side within its own VM instead of applying the single-host disjoint split across machines; publishability must exclude client-saturated cells per cell (with disclosed counts) rather than failing the whole run on any saturated cell.

## Impact

- Affected code (implementation phase, not this proposal): `apps/benchmark/src/exec/system.js` (pin allocation), `apps/benchmark/scripts/run.js` + `apps/benchmark/src/cloud/cloud-remote.js` (two-machine client/server pinning and thread resolution), `apps/benchmark/src/gates/publishable.js` (per-cell saturation handling), scoreboard/report section rendering (percentile columns, saturated-cell disclosure), catalog raw baseline servers where the hello handler constructs per-request objects.
- Affected artifacts: future `REPORT.md` outputs (cell exclusion counts, corrected pinning metadata). Historical 2026-12-12 Bun numbers remain diagnostic-only and must not be cited as publishable; the state note in `apps/benchmark/CLOUD-RUN-STATE-2026-12-12.md` already records this.
- No changes to published packages, public APIs, routing, middleware, DI, or adapter runtime contracts. No changeset is expected for benchmark-only tooling unless repository policy requires one for `apps/benchmark` (to be confirmed in design).
- Verification cost: unit tests for pin allocation/publishable derivation, plus one Bun two-machine cloud rerun (~1 h, ~$0.45 at `c8i.xlarge` pricing) to prove the profile now reports publishable with unsaturated client cells.
