<template id="investigation-record" version="4.0.0" playbook_equiv=".playbook-work/{task}/report.json">
<schema>
Compact end-to-end record (`P0..P9`) for repositories without `.playbook/PLAYBOOK.md`.
</schema>
<fields>
```json
{
  "meta": {"title": "", "date": "YYYY-MM-DD", "revision": "", "mode": "investigate|engineer|audit|architecture", "status": "open|accepted|rejected|inconclusive"},
  "contract": {"question": "", "workload": "", "invariants": [], "primary_metric": "", "guardrails": [], "targets": []},
  "cost_model": {"ops_complexity": "", "alloc_bytes_per_req": "", "copies": "", "on_off_cpu": "", "io_wait": "", "startup": ""},
  "hypotheses_ref": "templates/hypothesis-experiment.md",
  "evidence": [{"id": "E1", "claim": "", "label": "MEASURED|SOURCE|DOC|SPEC|REFERENCE|INFERRED|UNMEASURED|UNKNOWN", "source": "", "result": "", "limitation": ""}],
  "candidates": [{"option": "", "amdahl_share": "", "tradeoff": "", "fallback": ""}],
  "verification": {"commands": [], "not_run": [], "before_after": {}, "guardrails_passed": false},
  "decision": {"disposition": "ACCEPT|REVISE|REVERT|DEFER|BLOCKED", "rollback_trigger": "", "residual_risks": []}
}
```
</fields>
</template>
