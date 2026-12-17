# @nextrush/observe — Architecture

Layer-4 observability meta-package.

```text
@nextrush/telemetry ──┐
@nextrush/otel ───────┼──► @nextrush/observe (owns observe() / ObserveModule)
@nextrush/profiler ───┘
```

DAG is acyclic: `telemetry` ← `otel` ← `observe`, and `profiler` ← `observe`. Neither `telemetry` nor `otel` may depend on `@nextrush/observe` (including as a `devDependency`).

Internal modules: `observe-handle`, `observe-lifecycle`, `observe-endpoints`, `observe-module`.
