# AGENTS.md Integration Snippet (`v4.2.0`)

```xml
<performance_policy skill="systems-performance-engineering" version="4.2.0">
- Load `systems-performance-engineering` (`SKILL.md`) for performance diagnosis, optimization, benchmarking, profiling, or capacity changes.
- Precedence: repo `AGENTS.md` > `.playbook/PLAYBOOK.md` (`9.0.0`) > repo-local profiling skills (`framework-profiling`) > `systems-performance-engineering`.
- In NextRush repositories, read `.playbook/tools.yaml` and `.playbook/schemas/verdict.v1.json`, scaffold `.playbook-work/{task}/` via `node .playbook/bin/check.mjs init`, validate with `check.mjs verdict|report`, and maintain hygiene via `work status|prune`.
- Enforce disqualification rules: no `5–10s` toy baselines (`>= 30s` steady dev, `>= 60s` publish), no Amdahl blindness, no V8->JSC/Edge extrapolation (`[UNMEASURED]` if untested), no self-certification, and mandatory `<tool> --help` precheck.
</performance_policy>
```
