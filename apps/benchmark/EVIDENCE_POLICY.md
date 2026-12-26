# Benchmark Evidence Policy

Single source of truth: [`src/core/evidence-policy.js`](./src/core/evidence-policy.js) (`EVIDENCE_POLICY` v1.0.0).

Every gate (`src/gates/evidence-contract.js`, `src/gates/publishable.js`, `src/gates/publish-mode.js`) reads shared thresholds and blocker predicates from `EVIDENCE_POLICY`. Profile definitions and profile allowlist membership remain owned by `catalog/profiles.js`; gates consume that catalog instead of defining profile membership themselves.

## Canonical Thresholds

| Constant | Value | Enforcement |
| --- | --- | --- |
| `VERDICT_MIN_DURATION_SEC` | `30` | Steady-state duration floor for `VERDICT_ELIGIBLE` and `PUBLISHABLE` runs. |
| `VERDICT_MIN_WARMUP_SEC` | `15` | Framework warmup floor for `VERDICT_ELIGIBLE` and `PUBLISHABLE` runs. |
| `VERDICT_MIN_SCENARIO_WARMUP_SEC` | `2` | Per-scenario warmup floor for `PUBLISHABLE` runs. |
| `MAX_HOST_LOAD_PER_CPU` | `0.35` | CPU-scaled host load ceiling via `maxHostLoadForCpus(logicalCpus) = round2(logicalCpus * 0.35)`. Fallback `unknownCpuHostLoadAvg` (`1.0`) applies only when `logicalCpus` is absent or non-positive. |
| `MAX_CLIENT_CPU_BUSY_PCT` | `70` | Strict `< 70%` required; `busyPct >= 70` marks the run `INVALID` / saturated. |
| `driverSelfCpuPctOfAssigned.singleCoreLimit` | `90` | Controlled-mode policy value for driver self-CPU when one logical CPU is assigned (the general `limit` is `70`). |
| `MAX_CLIENT_SIBLING_NOISE_PCT` | `15` | Distinct ceiling for client HT-sibling interference (`>= 15%` invalidates CI evidence; warns in dev). |
| `MAX_SERVER_SIBLING_NOISE_PCT` | `15` | Distinct ceiling for server HT-sibling interference (`>= 15%` invalidates CI evidence; warns in dev). |
| `MIN_RUNS` | `3` | Minimum repeated runs to report variance on a publishable run. |
| `MIN_CONCURRENCY_LEVELS` | `2` | Minimum concurrency levels for a publishable run. |
| `VERDICT_MIN_PAIRS` | `5` | Minimum paired trials for `VERDICT_ELIGIBLE`. |
| `PUBLISHABLE_MIN_PAIRS` | `8` | Minimum paired trials for `PUBLISHABLE` tier and `confirmatory` statistical strength. |
| `MIN_PMU_MUX_PCT` | `90` | Default minimum PMU multiplexing percentage. |
| `minSampleCoveragePct` | `80` | Minimum telemetry sample coverage percentage. |

## Evidence Tiers

- `INVALID`: stale `dist/`, client CPU `>= 70%`, HT-sibling interference above client or server ceiling (CI mode), suspend/resume crossed, power AC-to-battery (CI mode), foreign CPU contention (CI mode), or wire response errors.
- `SMOKE_ONLY`: steady duration `< 30s` or warmup `< 15s`.
- `DIAGNOSTIC_ONLY`: missing wire pass, missing telemetry, paired trials `< 5`, host load above `maxHostLoadForCpus(logicalCpus)`, invalid PMU mux, or incomplete requested pass.
- `VERDICT_ELIGIBLE`: all verdict gates pass with `pairs >= 5` (or `publishable: true` runs with `5 <= pairs < 8`).
- `PUBLISHABLE`: all verdict gates pass with `publishable: true` and `pairs >= 8`.

## Shared Blocker Predicates

Pre-flight (`src/gates/publish-mode.js`) and post-run (`src/gates/publishable.js`) call the same predicates from `src/core/evidence-policy.js`:

- `checkPublishProfile`: rejects non-publishable or missing profiles with `E_PUBLISH_PROFILE` and dynamically lists `PUBLISHABLE_PROFILE_NAMES` from `catalog/profiles.js`.
- `checkPublishTool`: rejects missing or non-publishable fallback drivers with `E_PUBLISH_TOOL`.
- `checkBuildFreshness`: fails closed on unchecked (`E_PUBLISH_BUILD_UNVERIFIED`) or stale (`E_PUBLISH_STALE_BUILD`) builds.
- `checkHostLoad`: fails closed on missing load telemetry or load exceeding `maxHostLoadForCpus(logicalCpus)` with `E_PUBLISH_HOST_LOAD`.
