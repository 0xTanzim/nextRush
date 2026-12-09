<template id="performance-budget" version="4.0.0" playbook_equiv="apps/benchmark/suites/dev-check/budgets.json">
<schema>
Defines quantitative regression gates (`Observe | Warn | Block`) and statistical noise tolerances.
</schema>
<fields>
```json
{
  "name": "<budget_id>",
  "status": "Observe|Warn|Block",
  "metric": "<latency_p99_us|throughput_rps|rss_mb|bundle_kb|cold_start_ms>",
  "direction": "lower_is_better|higher_is_better",
  "workload_and_runtime": {"workload": "", "runtime": "", "affinity": ""},
  "method": {"tool": "", "warmup_s": 20, "steady_s": 60, "paired_runs": 5},
  "thresholds": {"baseline": "", "target_limit": "", "noise_band_pct": "", "hard_safety_limit": ""},
  "on_violation": {"action": "block_merge|alert|revert", "escalation": ""}
}
```
</fields>
</template>
