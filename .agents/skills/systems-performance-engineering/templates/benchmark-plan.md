<template id="benchmark-plan" version="4.0.0" playbook_equiv=".playbook-work/{task}/state.json">
<schema>
Disqualification: `warmup_s < 15` or `steady_s < 45` for steady-state server claims is invalid. Use interleaved paired A/B order on `powersave` or shared hosts.
</schema>
<fields>
```json
{
  "class": "<micro|component|inproc|wire_http|soak|cold_start>",
  "load_model": "<open_loop_co_corrected|closed_loop_explicit_limit>",
  "affinity": "<taskset -c ...|none>",
  "protocol": {
    "warmup_s": 20,
    "steady_s": 60,
    "paired_runs": 5,
    "order": "ABBA_interleaved"
  },
  "commands": {
    "baseline": "<exact_cmd>",
    "candidate": "<exact_cmd>"
  },
  "statistics": ["median", "p50", "p95", "p99", "p99_9", "mad_or_iqr", "paired_delta_ci"],
  "guardrails": ["error_rate", "rss_mb", "heap_mb", "startup_ms"]
}
```
</fields>
</template>
