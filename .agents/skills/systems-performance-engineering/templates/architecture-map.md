<template id="architecture-map" version="4.0.0" playbook_equiv=".playbook-work/{task}/facts.md">
<schema>
Required in standalone/non-Playbook repos. In NextRush, record request/allocation paths in `.playbook-work/{task}/facts.md` (`S5`).
</schema>
<fields>
```json
{
  "revision": "<git_sha_or_branch>",
  "entry_points": ["<file:line>"],
  "lifecycle_phases": {
    "build": ["<step_or_cost>"],
    "startup": ["<init_cost>"],
    "first_use": ["<lazy_init_or_jit>"],
    "steady_state": ["<stage_1 -> stage_2 -> ...>"],
    "overload_failure_cancel": ["<backpressure_abort_cleanup>"]
  },
  "trust_and_runtime_boundaries": ["<app|framework|adapter|runtime|kernel|nic|external>"],
  "hot_allocation_and_copy_sites": ["<symbol@file:line: bytes_or_reason>"],
  "fast_vs_slow_paths": {
    "fast_path_preconditions": ["<invariant>"],
    "fallback_path": "<symbol_or_behavior>"
  }
}
```
</fields>
</template>
