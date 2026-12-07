# AGENTS.md Integration Snippet (`v4.0.0`)

```xml
<performance_policy skill="systems-performance-engineering" version="4.0.0">
- Load `systems-performance-engineering` (`SKILL.md`) for performance diagnosis, optimization, benchmarking, profiling, or capacity changes.
- Precedence: repo `AGENTS.md` > `.playbook/PLAYBOOK.md` (`8.1.0`) > repo-local profiling skills (`framework-profiling`, `framework-audit-profiling`) > `systems-performance-engineering`.
- In NextRush repositories, scaffold `.playbook-work/{task}/` via `node .playbook/bin/check.mjs init` and use `perf.md` (`NRPB-RP-01`) or `observability.md` (`NRPB-RP-13`) instead of duplicate Markdown templates.
- Enforce disqualification rules: no `5–10s` toy baselines, no Amdahl blindness, no V8->JSC/Edge extrapolation (`[UNMEASURED]` if untested), no self-certification, and mandatory `<tool> --help` precheck.
</performance_policy>
```
