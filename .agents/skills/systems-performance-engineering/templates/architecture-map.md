# NextRush Architecture Map

> Repository-derived record. Populate only after inspecting the actual repository. Mark each statement **Verified**, **Inferred**, or **Unknown**. Do not copy generic checklist items as facts.

## Snapshot
- Repository / package:
- Commit or revision:
- Date inspected:
- Applicable `AGENTS.md` instructions:
- Runtime/toolchain versions:
- Supported runtime/platform matrix (source of evidence):
- Known limitations:

## Workspace and package boundaries
| Package/module | Responsibility | Public entrypoint | Depends on | Used by | Source/test locations | Status |
|---|---|---|---|---|---|---|
| | | | | | | |

## Core abstractions and ownership
| Abstraction | Source path/symbol | Created by | Lifetime/owner | Mutability | Cleanup/error behavior | Evidence |
|---|---|---|---|---|---|---|
| | | | | | | |

## Runtime and adapter boundaries
| Runtime/adapter | Entry point | Host request/response types | Runtime-specific behavior | Capability gaps | Conformance tests | Evidence |
|---|---|---|---|---|---|---|
| | | | | | | |

## Request lifecycle
| Stage | Source path/symbol | Scope (startup/request/response/etc.) | Work performed | Optional? | Error/abort behavior | Evidence/tests |
|---|---|---|---|---|---|---|
| Ingress | | | | | | |
| Adapter normalization | | | | | | |
| Context/lifecycle | | | | | | |
| Routing | | | | | | |
| Middleware/hooks | | | | | | |
| Parsing/validation | | | | | | |
| Dependency resolution | | | | | | |
| Handler | | | | | | |
| Response construction | | | | | | |
| Adapter output | | | | | | |
| Cleanup | | | | | | |

## Cross-cutting subsystems
| Concern | Implementation | Boundary/contract | Tests | Open questions |
|---|---|---|---|---|
| Errors | | | | |
| Cancellation/timeouts | | | | |
| Streaming/backpressure | | | | |
| Logging/tracing/metrics | | | | |
| Security/resource limits | | | | |
| DI/provider scopes | | | | |
| Serialization | | | | |
| Build/package exports | | | | |

## Performance infrastructure
- Existing benchmark commands/scripts (verified):
- Existing profiling skill/procedure (verified):
- Existing audit/report artifacts:
- Historical baselines:
- CI performance checks:
- Known benchmark limitations:

## Critical execution paths
1. Small successful request:
2. Route miss/method mismatch:
3. Middleware short-circuit/error:
4. Validation/DI failure:
5. Streaming response/slow consumer:
6. Abort/disconnect/timeout:
7. Large but permitted payload:

## Unknowns and next inspections
| Question | Why it matters | Evidence needed | Owner/next action |
|---|---|---|---|
| | | | |

## Maintenance
- Sections revalidated at revision:
- Changed paths since previous map:
- Stale statements removed:
