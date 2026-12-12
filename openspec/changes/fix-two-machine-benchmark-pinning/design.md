# Design

## Context

Current pinning flow (source-confirmed):

- `apps/benchmark/src/cli/run-plan.js:35` `resolvePinning()` auto-allocates disjoint server/client pins via `allocateDisjointPins()` (`apps/benchmark/src/exec/system.js:132`) whenever Linux + taskset, with no two-machine awareness.
- In two-machine cloud runs, `run.js` executes on the **client VM** (`buildTwoMachineClientScript` sets `REMOTE_AGENT_URL`). The client-side allocation computes both pins from the *client* VM topology: on `c8i.xlarge` (4 vCPUs = 2 physical cores × 2 SMT) it yields server pin `1,3` (one physical core, sent to the agent) and client pin `0` (one logical CPU).
- The remote agent (`remote-server-agent.js:93`) applies the received `pinCores` verbatim on the server VM. `resolveClientThreads` then caps wrk/oha threads to the pinned client CPU count (1), so the load generator saturates at ~150–200k rps and `derivePublishable` (`apps/benchmark/src/gates/publishable.js`) fails the whole profile when any run exceeds 70% client busy.
- Evidence: 2026-12-12 Bun run — client CPU >70% in 192 runs, wrk threads 1, server pinned to cores 1,3. Node run escaped only because its rates were lower. See `apps/benchmark/CLOUD-RUN-STATE-2026-12-12.md`.

## Goals / Non-Goals

**Goals:**

- Two-machine runs pin each side within its own VM: server on all-but-reserved cores of the server VM, load generator on all-but-one cores of the client VM with matching thread count.
- Publishability scoring excludes client-saturated runs per cell with disclosed counts, instead of poisoning the whole profile.
- Report tables stop rendering percentile columns the measuring tool did not produce.
- The raw hello baseline stops doing per-request header-object construction its framework counterparts do not do.

**Non-Goals:**

- No framework runtime behavior changes (core/router/adapters untouched).
- No change to single-host local pinning semantics for same-machine runs.
- No rewriting of historical results; the 2026-12-12 Bun run stays diagnosed as not publishable.
- No new instance types, regions, or cloud topology changes; the existing two-machine c8i placement-group setup stays.

## Decisions

### D1: Remote mode is detected from the existing two-machine environment, pins computed per VM

`resolvePinning` gains a remote mode: when `REMOTE_AGENT_URL` is set (already injected by `buildTwoMachineClientScript`), the client VM computes only its own load-generator pin — all logical CPUs except the first (OS/reserved) — and does not compute a server pin from client topology. The remote agent computes the server pin locally with a new `allocateServerOnlyPin()` helper in `system.js`: all logical CPUs except those of the first physical core group (OS reserve), falling back to all-but-first logical CPU when topology groups are unavailable or degenerate (single group containing all CPUs, as some hypervisors expose).

Rationale: each VM is quiet and single-purpose; the only contention left is OS/IRQ work, which one reserved core absorbs. Rejected alternatives:

- *Bigger client instance only* (`c8i.2xlarge` client, current pinning): masks the bug, still wastes server cores, breaks again on the next topology. Rejected.
- *No pinning in two-machine mode*: simplest, but OS and interrupt load then land on arbitrary cores including the server's, adding exactly the noise pinning exists to remove on a shared-tenancy VM. Rejected.
- *Keep sending server pin from client*: only correct when both VMs share identical topology (true today, fragile tomorrow). Rejected.

### D2: Saturated runs are filtered once, before scoring and gate evaluation

A single filtering step at results load/report build removes runs whose recorded client busy exceeds the ceiling, counts them per cell, and feeds both the scoreboard and `derivePublishable`. Publishability then requires at least one surviving run in every scored cell; the report discloses excluded counts. Rationale: scoring and gating must consume the *same* run set or the report can rank on runs the gate disclaims. Rejected: keeping the whole-profile failure (one saturated cell at an extreme sweep rate poisons clean low-rate cells — the 2026-12-12 Bun evidence).

### D3: Percentile columns follow the measuring tool

Main-table percentile columns are rendered only when the cell's tool reported them. wrk cells omit p95/p99.9; oha rate-sweep cells keep p50/p95/p99/p99.9. Rejected: filling N/A columns (invites citing unmeasured percentiles) and switching main cells to oha (larger change, different load model; profile comparability with historical runs matters).

### D4: Raw baseline hello becomes prebuilt-string minimal

Raw Bun/Node hello handlers construct the response from a prebuilt body string and shared static init instead of spreading a headers object and re-stringifying per request. This removes the above-baseline (>1.0 ratio) artifacts the 2026-12-12 report flagged. The deviation table entry for raw servers is updated to match. Rejected: dropping the raw baseline (it is the suite's floor reference for every other scenario).

## Risks / Trade-offs

- [Server pin spanning multiple physical cores changes measured numbers vs historical runs] → Expected and desired; historical runs stay labeled with their recorded pinning, new runs record theirs. No silent mixing of methodologies in one comparison.
- [Hypervisor topology misreporting (single sibling group) makes all-but-first allocation pin wrong] → `allocateServerOnlyPin` falls back to logical-CPU arithmetic and the report records the actual pin used, so a bad allocation is visible, not silent.
- [Per-cell exclusion could hide a systematically saturated client at all rates] → Publishability still fails when any scored cell has zero unsaturated runs; exclusion counts are disclosed in the report.
- [Remote agent pin change alters behavior for non-AWS remote uses] → Explicit `pinCores` in the agent request still wins when provided; only the auto-computed default changes.

## Migration Plan

No data migration. Rollout is code-only inside `apps/benchmark`:

1. Implement D1–D4 with unit tests (pin allocation on synthetic topologies, publishable derivation with saturated fixtures, report column rendering).
2. Run affected package suites + local single-host benchmark smoke (dev-check probe) to prove local mode unchanged.
3. Rerun the Bun two-machine cloud run (~1 h, ~$0.45) as the acceptance evidence: REPORT must show multi-core client pinning, client CPU below ceiling in scored cells, and a publishable verdict.
4. Rollback: revert the commit; historical results and the state note remain valid either way.

## Open Questions

- Does the suite's two-machine client script pass pinning flags that would override the new remote-mode default on some paths (e.g. `--no-pin` smoke runs)? Resolved during implementation by auditing `buildTwoMachineClientScript` callers; spec behavior (recorded pins match spec) is unaffected either way.
