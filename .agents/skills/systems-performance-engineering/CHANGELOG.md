# Changelog

## 4.2.0 — 2026-12-22

- **Workflow & Harness Sync:** Aligned `framework-profiling` (`2.2.0`) and `references/21-nextrush-request-path.md` with live `perf-loop.mjs` (`init|evaluate|status|rollback`, `METRIC_REGISTRY`), `13` scenarios, `evidence-contract.js` tiers, `tools.yaml`, `verdict.v1.json`, `G0 -> G5`, `F1-F8`, `check.mjs verdict|work status|work prune`, SQLite ledger v3, and `runtime-baseline.json` (`Node 26.15.1`, `Bun 1.5.0`, `Deno 2.9.9`, `workerd 1.20261217.1`).
- **Contradiction Fixes:** Removed banned `autocannon`/`wrk2` recommendation in `references/18`, dropped dead `framework-audit-profiling` from `AGENTS-md-integration.md`, aligned steady-state durations (`>= 30s` dev / `>= 60s` publish), and updated `Bun 1.4.5` → `Bun 1.5.0`.
- **Concept Parity with Playbook `9.0.0` + `KN-31`:** Closed all missing queuing, GC/memory, TMA/frontend, JSC/V8/workerd/string, kernel/TCP/codec, profiler, and statistical-rigor gaps across `references/{01,06,07,10,13,14,17,18,21}`.
- **Drift Guardrails:** Extended `scripts/validate_skill.py` to reject stale `framework-audit-profiling` references and unflagged `autocannon` recommendations in active docs.

## 4.0.0 — 2026-12-07

- **AI-Native Format Migration:** Rewrote `SKILL.md` (`335` lines -> compact `< 190` lines), all `26` `references/*.md`, and `7` `templates/*.md` into hybrid **YAML frontmatter + Semantic XML + Markdown** with zero human-oriented prose or meta-packaging instructions in runtime context.
- **NextRush & Playbook `8.1.0` Sync:** Updated `references/21-nextrush-request-path.md` and `<companion_protocol>` to bind directly to `.playbook/PLAYBOOK.md` (`8.1.0`), `perf.md`, `observability.md`, `check.mjs init|sync-receipts|report`, `measure_construct_costs.mjs`, `analyze_paired_samples.py`, and current packages (`@nextrush/{core,router,runtime,cls,errors,otel,profiler,telemetry,stream,adapters/*}`).
- **Domain & Runtime Refreshes:** Fixed duplicate `## 7.` heading in `references/17`, expanded V8 (`Node 26`) vs JSC (`Bun 1.4.5`) vs `workerd`/Deno coverage (`03`, `10`, `22`, `24`), added `powersave`/shared-host paired protocol (`18`, `23`), extended taxonomy (`167–174` in `00`), and refreshed `25-authoritative-source-index.md` (`2026-12-07`).
- **Validator & Hygiene:** Upgraded `scripts/validate_skill.py` and `scripts/build_manifest.py` with XML balance checking, duplicate heading detection, stale-token rejection, and `scripts/test_validator.py`; retired legacy v3 audit report, README, and manual quality scorecard from runtime package requirements.

## 3.0.0 — 2026-12-03

- Cross-language/platform v3 package with `00..25` references, `166` taxonomy topics, `8` templates, and SHA-256 manifest validator.
