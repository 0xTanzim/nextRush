---
"@nextrush/types": patch
"@nextrush/core": patch
"@nextrush/telemetry": patch
"@nextrush/router": patch
"@nextrush/runtime": patch
"@nextrush/adapter-node": patch
"@nextrush/adapter-nextjs": patch
"@nextrush/errors": patch
"@nextrush/logger": patch
"@nextrush/class": patch
"@nextrush/stream": patch
---

Unify telemetry onto a single core-owned request envelope and options-closed IR pass (Phase 2 single-engine cutover):

- **Types (`@nextrush/types`)**: Additive `finalizeTelemetry?` on compiled-app contracts and centralized telemetry carrier/IR-pass symbols consumed by core and adapters.
- **Core (`@nextrush/core`)**: New `createTelemetryEnvelope()` with pooled carriers, post-guard `onRouteMatched` on `baseSlotExec`, `finalizeTelemetry` settlement (including `nr.caughtError` for handled 5xx), and removal of `TELEMETRY_COMPILER_KEY` / legacy compiler bypass.
- **Telemetry (`@nextrush/telemetry`)**: Options-closed `TELEMETRY_IR_PASS_KEY` IR pass; delete legacy `compileInstrumented*` / `UNSAMPLE_CARRIER_MAP` paths; keep public `applyTelemetryIRPass` compatible.
- **Router (`@nextrush/router`)**: Drop dead unsample-map reads; keep `methodToId` / route-id wiring aligned with compiled Tier-1 matching.
- **Runtime (`@nextrush/runtime`)**: Structural optional `finalizeTelemetry?` on boot/web runner apps; exact `Response.status` settlement for deadlines, errors, and aborts.
- **Node adapter (`@nextrush/adapter-node`)**: Wire exact-status `finalizeTelemetry` across timeout / error / success paths.
- **Next.js adapter (`@nextrush/adapter-nextjs`)**: Read-only matcher mount-mismatch probe (no synthetic engine fetch / phantom spans).
- **Errors (`@nextrush/errors`) & Logger (`@nextrush/logger`)**: Correlate live W3C `traceId` from real `createTelemetry()` context; never emit unsampled `000…` sentinel exemplars.
- **Class (`@nextrush/class`)**: Align controller telemetry stage wrapping with the single-engine IR pass.
- **Stream (`@nextrush/stream`)**: Settle owned streams through `carrier.finalize`, release ownership on pre-write `discard()`, and complete cleanup if telemetry throws.
