# Delta for gap-checklist-accuracy

## ADDED Requirements

### Requirement: Observability gap checklist items T025–T028 reflect verified implementation
Upon completion of `telemetry-otel-profiling` Phase 5b verification, `docs/audits/03-gap-checklist.md` items `T025`, `T026`, `T027`, and `T028` SHALL be updated with citable package paths, test/conformance evidence, and recomputed summary counts.

#### Scenario: Gap checklist updated after Phase 5b proof gates pass
- **GIVEN** passing unit, conformance (`#54–#59`), and `G0 -> G5` benchmark verification for `@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler`
- **WHEN** `docs/audits/03-gap-checklist.md` is updated
- **THEN** `T025–T028` SHALL reference verified packages and test/report paths with accurate recomputed totals
