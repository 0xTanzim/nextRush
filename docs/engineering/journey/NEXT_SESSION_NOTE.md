# Next Session Note — Cold Start, Hot Reload & Wire POST Throughput

**Last completed state:** `perf/boot-compiled-di-class` @ `b03d1ac9` (Waves 1–3 silicon-to-wire optimization + DoS hardening + `AGENTS.md` Cross-adapter parity & sync rule at line 91).
**Tooling & Evidence Standards:** [Tools Preference](../tools-preference.md) | [Agent Evidence & Tooling Guideline](../agent-evidence-and-tooling-guideline.md) (`G0 -> G5` mandatory proof chain — read before any benchmark or profiling run).

## Start Here Next Time

### 1. Cold Start, Restart & Hot-Reload (`packages/dev/src/`, `packages/{core,runtime,router}/src/`)

Current `dev-check cold --built` baselines:

- **Bun:** `n=25` = **15.4 ms** (`1.38x` vs Hono `11.1 ms`) | `n=1000` = **27.7 ms** (`0.76x` vs Hono `36.6 ms`)
- **Node:** `n=25` = **104.0 ms** (`1.21x` vs Hono `85.9 ms`) | `n=1000` = **124.1 ms** (`0.56x` vs Hono `221.4 ms`)

Next steps:
- Profile small-app (`n=25`) module-eval and startup import cost to close the gap against Hono (`15.4 vs 11.1 ms` on Bun, `104.0 vs 85.9 ms` on Node).
- Audit `packages/dev/src/` (`cli.ts`, `loaders/`, `runtime/`) for dev restart latency and hot-path reloading.

### 2. Wire `POST` Throughput & L1I Instruction Footprint

- Address `POST` wire gap seen in `dev-check` (`34,032` vs `35,780 RPS` Bun; `19,152` vs `22,661 RPS` Node) and reduce Front-End / `L1I MPKI` (`~97–110` in 45s Zipf-200 soak), keeping all sibling adapters synced per `AGENTS.md` §4.
